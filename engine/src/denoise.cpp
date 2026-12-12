#include "common.hpp"
#include <numeric>

namespace sl {
namespace {
// Exact disk BVH: point-to-box lower bounds prove kNN completion across all LODs.
struct Record {V3 xyz;uint32_t node,index;uint8_t target=0;};
struct Score {uint32_t node,index;double value;};
struct Source {std::string key;uint64_t count;};
struct Branch {V3 min{inf,inf,inf},max{-inf,-inf,-inf};uint64_t count=0;int left=-1,right=-1;};
void extend(Branch& b,const Record& r){b.count++;for(int k=0;k<3;k++){b.min[k]=std::min(b.min[k],r.xyz[k]);b.max[k]=std::max(b.max[k],r.xyz[k]);}}
double lower(const V3& p,const Branch& b){double d=0;for(int k=0;k<3;k++){double x=std::max({b.min[k]-p[k],0.,p[k]-b.max[k]});d+=x*x;}return d;}
double distance(const V3& a,const V3& b){double d=0;for(int k=0;k<3;k++){double x=a[k]-b[k];d+=x*x;}return d;}
struct Cleanup {fs::path directory;~Cleanup(){std::error_code ec;fs::remove_all(directory,ec);}};
struct DiskIndex {
  fs::path directory;const J& req;size_t leafLimit,nodeLimit;uint64_t readBytes=0;
  std::vector<Branch> branches;
  fs::path file(int id)const{return directory/(std::to_string(id)+".bin");}
  template<class F>void each(int id,F&& visit){
    std::ifstream f(file(id),std::ios::binary);if(!f)throw std::runtime_error("Cannot open neighborhood block");
    std::array<Record,1024> batch;uint64_t remaining=branches.at(id).count;
    while(remaining){check_cancel(req);size_t n=size_t(std::min<uint64_t>(remaining,batch.size())),bytes=n*sizeof(Record);
      if(!f.read(reinterpret_cast<char*>(batch.data()),std::streamsize(bytes)))throw std::runtime_error("Truncated neighborhood block");readBytes+=bytes;remaining-=n;
      for(size_t i=0;i<n;i++)visit(batch[i]);
    }
  }
  void split(int id,int depth=0){
    check_cancel(req);auto parent=branches.at(id);if(parent.count<=leafLimit)return;
    int axis=0;for(int k=1;k<3;k++)if(parent.max[k]-parent.min[k]>parent.max[axis]-parent.min[axis])axis=k;
    double middle=std::midpoint(parent.min[axis],parent.max[axis]);
    // Coincident leaves remain streamed on disk, never truncated to a point budget.
    if(depth>=64||middle<=parent.min[axis]||middle>=parent.max[axis])return;
    if(branches.size()+2>nodeLimit)throw std::runtime_error("Neighborhood index exceeds configured memory budget");
    int left=int(branches.size()),right=left+1;branches.emplace_back();branches.emplace_back();
    std::ofstream a(file(left),std::ios::binary),b(file(right),std::ios::binary);if(!a||!b)throw std::runtime_error("Cannot create neighborhood blocks");
    each(id,[&](const Record& r){int child=r.xyz[axis]<middle?left:right;extend(branches.at(child),r);auto& f=child==left?a:b;f.write(reinterpret_cast<const char*>(&r),sizeof(r));});
    a.close();b.close();if(!a||!b)throw std::runtime_error("Cannot write neighborhood blocks; check free disk space");
    branches.at(id).left=left;branches.at(id).right=right;fs::remove(file(id));split(left,depth+1);split(right,depth+1);
  }
};
struct KdLeaf {
  std::vector<Record> records;
  void build(size_t lo,size_t hi,int depth=0){if(hi<=lo+1)return;size_t mid=(lo+hi)/2;int axis=depth%3;
    std::nth_element(records.begin()+lo,records.begin()+mid,records.begin()+hi,[&](const Record& a,const Record& b){return a.xyz[axis]<b.xyz[axis];});
    build(lo,mid,depth+1);build(mid+1,hi,depth+1);
  }
  template<class F,class Bound>void visit(const Record& query,size_t lo,size_t hi,int depth,F& point,Bound& bound){
    if(lo>=hi)return;size_t mid=(lo+hi)/2;point(records[mid]);int axis=depth%3;double delta=query.xyz[axis]-records[mid].xyz[axis];
    if(delta<=0){visit(query,lo,mid,depth+1,point,bound);if(delta*delta<=bound())visit(query,mid+1,hi,depth+1,point,bound);}
    else {visit(query,mid+1,hi,depth+1,point,bound);if(delta*delta<=bound())visit(query,lo,mid,depth+1,point,bound);}
  }
};
struct Search {
  DiskIndex& disk;const J& req;uint64_t budget,used=0,clock=0,queries=0;
  struct Cached {KdLeaf leaf;uint64_t used=0,bytes=0;};std::map<int,Cached> cache;
  template<class F,class Bound>void leaf(int id,const Record& query,F& point,Bound& bound){
    if(disk.branches.at(id).count>disk.leafLimit){disk.each(id,point);return;}
    auto found=cache.find(id);
    if(found==cache.end()){
      uint64_t bytes=disk.branches.at(id).count*sizeof(Record);
      while(used+bytes>budget&&!cache.empty()){auto old=std::min_element(cache.begin(),cache.end(),[](auto& a,auto& b){return a.second.used<b.second.used;});used-=old->second.bytes;cache.erase(old);}
      auto& entry=cache[id];entry.bytes=bytes;entry.leaf.records.reserve(size_t(disk.branches.at(id).count));disk.each(id,[&](const Record& r){entry.leaf.records.push_back(r);});entry.leaf.build(0,entry.leaf.records.size());used+=bytes;found=cache.find(id);
    }
    found->second.used=++clock;found->second.leaf.visit(query,0,found->second.leaf.records.size(),0,point,bound);
  }
  template<class F,class Bound>void walk(int id,const Record& query,F& point,Bound& bound){
    if(!(++queries%4096))check_cancel(req);auto& b=disk.branches.at(id);if(lower(query.xyz,b)>bound())return;
    if(b.left<0){leaf(id,query,point,bound);return;}
    double a=lower(query.xyz,disk.branches.at(b.left)),c=lower(query.xyz,disk.branches.at(b.right));
    if(a<c){walk(b.left,query,point,bound);walk(b.right,query,point,bound);}else{walk(b.right,query,point,bound);walk(b.left,query,point,bound);}
  }
};
struct MaskWriter {
  fs::path output;const std::vector<Source>& sources;const J& req;
  struct Page {std::vector<uint8_t> bytes;};std::map<std::pair<uint32_t,uint64_t>,Page> pages;std::set<uint32_t> written;
  static constexpr uint64_t pageSize=8192;
  fs::path file(uint32_t node)const{return output/(sources.at(node).key+".mask");}
  void flush(std::pair<uint32_t,uint64_t> key){auto found=pages.find(key);std::fstream f(file(key.first),std::ios::binary|std::ios::in|std::ios::out);f.seekp(std::streamoff(key.second));f.write(reinterpret_cast<const char*>(found->second.bytes.data()),std::streamsize(found->second.bytes.size()));f.close();if(!f)throw std::runtime_error("Cannot finish point-mask page");pages.erase(found);}
  void put(uint32_t node,uint32_t index){
    auto& source=sources.at(node);if(index>=source.count)throw std::runtime_error("Invalid candidate identity");uint64_t size=(source.count+7)/8;
    if(written.insert(node).second){std::ofstream f(file(node),std::ios::binary);std::array<uint8_t,pageSize> zeros{};for(uint64_t i=0;i<size;i+=pageSize){check_cancel(req);f.write(reinterpret_cast<const char*>(zeros.data()),std::streamsize(std::min(pageSize,size-i)));}f.close();if(!f)throw std::runtime_error("Cannot initialize point-mask file");}
    uint64_t byte=index/8,offset=byte/pageSize*pageSize;auto key=std::make_pair(node,offset);
    if(!pages.contains(key)){if(pages.size()>=64)flush(pages.begin()->first);pages[key].bytes=read_range(file(node),offset,std::min(pageSize,size-offset));}
    pages.at(key).bytes.at(size_t(byte-offset))|=uint8_t(1<<(index&7));
  }
  J finish(){while(!pages.empty())flush(pages.begin()->first);J nodes=J::array();for(auto id:written)nodes.push_back({{"nodeKey",sources.at(id).key},{"pointCount",sources.at(id).count}});return nodes;}
};
J threshold(const J& req,const fs::path& output,const fs::path& scores,J summary,const std::vector<Source>& sources){
  auto p=req.at("parameters");bool sor=p.value("method",std::string("sor"))=="sor";
  double limit=summary.value("mean",0.)+p.value("alpha",1.)*summary.value("stddev",0.);uint64_t minimum=p.value("minNeighbors",6),candidates=0,seen=0;
  MaskWriter writer{output,sources,req};std::ifstream f(scores,std::ios::binary);if(!f)throw std::runtime_error("Missing neighborhood scores");
  Score score;while(f.read(reinterpret_cast<char*>(&score),sizeof(score))){if(!(++seen%4096))check_cancel(req);if(std::isfinite(score.value)&&(sor?score.value>limit:score.value<double(minimum))){writer.put(score.node,score.index);candidates++;}}
  if(!f.eof()||fs::file_size(scores)%sizeof(Score))throw std::runtime_error("Truncated neighborhood scores");
  summary["candidates"]=candidates;summary["threshold"]=sor?J(limit):J(minimum);summary["peakRssBytes"]=peak_memory();
  return {{"nodes",writer.finish()},{"summary",summary}};
}
}
J run_denoise(Cloud& cloud,const J& req){
  auto p=req.at("parameters");std::string method=p.value("method",std::string("sor"));bool sor=method=="sor";
  int k=p.value("k",16),memory=p.value("memoryMiB",256),leaf=p.value("leafPoints",32768);double radius=p.value("radius",1.),unit=p.value("metersPerUnit",1.),alpha=p.value("alpha",1.);
  if((!sor&&method!="radius")||k<2||k>512||memory<64||memory>2048||leaf<64||leaf>262144||!std::isfinite(radius)||radius<=0||!std::isfinite(alpha)||alpha<0||alpha>20||(unit!=1&&unit!=.3048))throw std::runtime_error("Invalid denoise parameters");
  auto output=path(req.at("output").at("directory"));fs::create_directories(output);std::vector<Source> sources;
  if(p.contains("reuse")){
    auto reuse=p.at("reuse"),meta=read_json(path(reuse.at("metadata")));for(auto& node:meta.at("sources"))sources.push_back({node.at("key"),node.at("count")});
    return threshold(req,output,path(reuse.at("scores")),meta.at("summary"),sources);
  }
  auto workspace=output/"work";if(!fs::create_directory(workspace))throw std::runtime_error("Neighborhood workspace already exists");Cleanup cleanup{workspace};
  uint64_t bytes=uint64_t(memory)*1024*1024;DiskIndex disk{workspace,req,size_t(leaf),size_t(std::min<uint64_t>(1000000,bytes/4/sizeof(Branch)))};disk.branches.reserve(disk.nodeLimit);disk.branches.emplace_back();
  std::ofstream spool(disk.file(0),std::ios::binary);if(!spool)throw std::runtime_error("Cannot create neighborhood spool");
  PointQuery target(req.at("input").value("query",J()));auto categories=req.at("input").value("categories",J());bool restrictNeighbors=p.value("restrictNeighbors",true);
  uint64_t eligible=0,neighbors=0;uint32_t current=0;std::string node;
  cloud.scan([&](Point& pt){
    if(pt.nodeKey!=node){node=pt.nodeKey;if(sources.size()>=bytes/8/sizeof(Source))throw std::runtime_error("Source node catalog exceeds neighborhood memory budget");current=uint32_t(sources.size());sources.push_back({node,pt.nodeCount});}
    if(pt.deleted)return;bool category=categories.is_null()||contains(categories,pt.category),hit=category&&target.hit(cloud,pt);
    if(!hit&&restrictNeighbors&&!category)return;
    Record r{{pt.xyz[0]*unit,pt.xyz[1]*unit,pt.xyz[2]*unit},current,uint32_t(pt.pointIndex),uint8_t(hit)};
    if(!std::all_of(r.xyz.begin(),r.xyz.end(),[](double v){return std::isfinite(v);}))throw std::runtime_error("Non-finite neighborhood coordinate");
    spool.write(reinterpret_cast<const char*>(&r),sizeof(r));extend(disk.branches[0],r);eligible+=hit;neighbors++;
  },req);
  spool.close();if(!spool)throw std::runtime_error("Cannot write neighborhood spool; check free disk space");if(!eligible)throw std::runtime_error("No valid target points for denoise");
  progress("index",0,neighbors);disk.split(0);Search search{disk,req,bytes/2};
  auto scores=output/"scores.bin";std::ofstream values(scores,std::ios::binary);if(!values)throw std::runtime_error("Cannot create neighborhood scores");
  uint64_t completed=0,valid=0,insufficient=0;double mean=0,m2=0;
  for(size_t id=0;id<disk.branches.size();id++)if(disk.branches[id].left<0)disk.each(int(id),[&](const Record& query){
    if(!query.target)return;check_cancel(req);double value=std::numeric_limits<double>::quiet_NaN();
    if(sor){std::priority_queue<double> nearest;auto bound=[&](){return nearest.size()<size_t(k-1)?inf:nearest.top();};
      uint64_t visits=0;auto point=[&](const Record& r){if(!(++visits%4096))check_cancel(req);if(r.node==query.node&&r.index==query.index)return;double d=distance(query.xyz,r.xyz);if(nearest.size()<size_t(k-1))nearest.push(d);else if(d<nearest.top()){nearest.pop();nearest.push(d);}};
      search.walk(0,query,point,bound);if(nearest.size()==size_t(k-1)){value=0;while(!nearest.empty()){value+=std::sqrt(nearest.top());nearest.pop();}value/=k-1;}else insufficient++;
    }else {uint64_t count=0,visits=0;double square=radius*radius;auto bound=[&](){return square;};auto point=[&](const Record& r){if(!(++visits%4096))check_cancel(req);if(r.node==query.node&&r.index==query.index)return;if(distance(query.xyz,r.xyz)<=square)count++;};search.walk(0,query,point,bound);value=double(count);}
    if(std::isfinite(value)){valid++;double delta=value-mean;mean+=delta/double(valid);m2+=delta*(value-mean);}
    Score score{query.node,query.index,value};values.write(reinterpret_cast<const char*>(&score),sizeof(score));if(!values)throw std::runtime_error("Cannot write neighborhood scores");if(!(++completed%1024))progress("neighbors",completed,eligible);
  });
  values.close();if(!values)throw std::runtime_error("Cannot finish neighborhood scores");
  J summary={{"targetPoints",eligible},{"neighborPoints",neighbors},{"validScores",valid},{"insufficientNeighbors",insufficient},{"mean",mean},{"stddev",valid?std::sqrt(std::max(0.,m2/double(valid))):0.},{"variance","population"},{"kIncludesSelf",true},{"indexBranches",disk.branches.size()},{"temporaryReadBytes",disk.readBytes},{"sourceScans",1},{"memoryMiB",memory}};
  J list=J::array();for(auto& source:sources)list.push_back({{"key",source.key},{"count",source.count}});write_json(output/"scores.json",{{"sources",list},{"summary",summary}});
  auto result=threshold(req,output,scores,summary,sources);result["scores"]=utf8(scores);result["scoreMetadata"]=utf8(output/"scores.json");return result;
}
}
