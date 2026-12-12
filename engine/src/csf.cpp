// SceneLoom adapter for jianboqi/CSF (Apache-2.0), pinned in csf-upstream.json.
// Cloth, Particle and interpolation are compiled from the unmodified upstream.
// Local adapter: bounded source scan, cancellation/progress, linear units,
// bounded raster gap filling, and immutable source-node classification assets.
#include "common.hpp"
#include "Cloth.h"
#include "c2cdist.h"
#include <optional>
namespace sl {
namespace {
// Upstream directional scan semantics, with linear-time scanline precomputation
// and a strict budget for sparse graph search instead of unbounded repeated BFS.
void rasterize(Cloth& cloth,const csf::PointCloud& points,const J& req) {
  for(size_t i=0;i<points.size();i++) {
    if(!(i%65536))check_cancel(req);
    const auto& v=points[i];
    int x=std::clamp(int((v.x-cloth.origin_pos.f[0])/cloth.step_x+.5),0,cloth.num_particles_width-1);
    int y=std::clamp(int((v.z-cloth.origin_pos.f[2])/cloth.step_y+.5),0,cloth.num_particles_height-1);
    auto p=cloth.getParticle(x,y);auto pos=p->getPos();double dx=v.x-pos.f[0],dz=v.z-pos.f[2],d=dx*dx+dz*dz;
    if(d<p->tmpDist){p->tmpDist=d;p->nearestPointHeight=v.y;p->nearestPointIndex=i;}
  }
  int w=cloth.num_particles_width,h=cloth.num_particles_height,n=cloth.getSize();
  std::vector<double> filled(size_t(n),MIN_INF);
  for(int y=0;y<h;y++){
    double found=MIN_INF;for(int x=w-1;x>=0;x--){int i=y*w+x;filled[i]=found;auto v=cloth.getParticle1d(i)->nearestPointHeight;if(v>MIN_INF)found=v;}
    found=MIN_INF;for(int x=0;x<w;x++){int i=y*w+x;if(filled[i]<=MIN_INF)filled[i]=found;auto v=cloth.getParticle1d(i)->nearestPointHeight;if(v>MIN_INF)found=v;}
  }
  for(int x=0;x<w;x++){
    double found=MIN_INF;for(int y=0;y<h;y++){int i=y*w+x;if(filled[i]<=MIN_INF)filled[i]=found;auto v=cloth.getParticle1d(i)->nearestPointHeight;if(v>MIN_INF)found=v;}
    found=MIN_INF;for(int y=h-1;y>=0;y--){int i=y*w+x;if(filled[i]<=MIN_INF)filled[i]=found;auto v=cloth.getParticle1d(i)->nearestPointHeight;if(v>MIN_INF)found=v;}
  }
  uint64_t searches=0;cloth.heightvals.resize(n);
  for(int i=0;i<n;i++){
    if(!(i%1024))check_cancel(req);auto p=cloth.getParticle1d(i);double value=p->nearestPointHeight;
    if(value<=MIN_INF)value=filled[i];
    if(value<=MIN_INF){
      std::queue<Particle*> q;std::vector<Particle*> seen{p};p->isVisited=true;
      auto enqueue=[&](Particle* v){if(!v->isVisited){v->isVisited=true;seen.push_back(v);q.push(v);}};
      for(auto v:p->neighborsList)enqueue(v);
      while(!q.empty()){
        if(++searches>50000000)throw std::runtime_error("CSF sparse raster exceeds search budget; select a smaller region");
        if(!(searches%65536))check_cancel(req);auto v=q.front();q.pop();
        if(v->nearestPointHeight>MIN_INF){value=v->nearestPointHeight;break;}
        for(auto neighbor:v->neighborsList)enqueue(neighbor);
      }
      for(auto v:seen)v->isVisited=false;
    }
    if(value<=MIN_INF)throw std::runtime_error("CSF terrain raster has no samples");cloth.heightvals[i]=value;
  }
}

constexpr uint64_t clothLimit=1000000;
constexpr size_t bucketLimit=250000;
struct Record { double x,y,z;uint32_t node,index; };
static_assert(sizeof(Record)==32);
using Key=std::pair<int64_t,int64_t>;
struct Tile { double x0,y0,x1,y1;int depth=0; };
struct SourceNode { std::string key;uint64_t count;bool written=false; };
struct Workspace {
  fs::path directory;
  explicit Workspace(const fs::path& output):directory(output/"csf-work") {if(!fs::create_directory(directory))throw std::runtime_error("CSF workspace already exists");}
  ~Workspace(){std::error_code ec;fs::remove_all(directory,ec);}
};
// At most 64 open bucket streams. Each eligible point is spooled once, not
// replicated into every halo. In-memory metadata scales with occupied buckets.
struct Buckets {
  fs::path directory;double step;uint64_t clock=0;
  struct Stream {std::ofstream file;uint64_t used;};
  std::map<Key,Stream> streams;std::map<Key,uint64_t> counts;
  struct Index {fs::path file;double x0,y0,x1,y1;uint64_t count;std::vector<size_t> children;};
  std::vector<Index> index;std::map<Key,size_t> roots;
  fs::path file(Key k)const{return directory/(std::to_string(k.first)+"_"+std::to_string(k.second)+".bin");}
  Key key(double x,double y)const{return {int64_t(std::floor(x/step)),int64_t(std::floor(y/step))};}
  void close(Key k){auto it=streams.find(k);it->second.file.close();if(!it->second.file)throw std::runtime_error("Cannot finish CSF bucket; check free disk space");streams.erase(it);}
  void add(const Record& r){
    auto k=key(r.x,r.y);if(!counts.contains(k)&&counts.size()>=bucketLimit)throw std::runtime_error("CSF exceeds 250000 occupied grid cells; select a smaller region");counts[k]++;
    if(!streams.contains(k)){
      if(streams.size()>=64){auto old=std::min_element(streams.begin(),streams.end(),[](auto& a,auto& b){return a.second.used<b.second.used;});close(old->first);}
      auto& s=streams[k];s.file.open(file(k),std::ios::binary|std::ios::app);if(!s.file)throw std::runtime_error("Cannot create CSF bucket");
    }
    auto& s=streams.at(k);s.used=++clock;s.file.write(reinterpret_cast<const char*>(&r),sizeof(r));if(!s.file)throw std::runtime_error("Cannot write CSF bucket; check free disk space");
  }
  void finish(){while(!streams.empty())close(streams.begin()->first);}
  // Split oversized disk buckets once into a quadtree. Adaptive tiles then read
  // only intersecting leaf blocks, rather than repeatedly reading a dense root.
  void refine(size_t limit,double resolution,const J& req,uint64_t& readBytes){
    std::array<Record,4096> batch;
    for(auto& [k,count]:counts){roots[k]=index.size();index.push_back({file(k),k.first*step,k.second*step,(k.first+1)*step,(k.second+1)*step,count,{}});}
    size_t leafLimit=std::max<size_t>(1024,limit/16);
    for(size_t id=0;id<index.size();id++){
      check_cancel(req);auto parent=index[id];if(parent.count<=leafLimit||parent.x1-parent.x0<=resolution)continue;
      if(index.size()+4>1000000)throw std::runtime_error("CSF disk index exceeds resource budget; select a smaller region");
      double mx=(parent.x0+parent.x1)/2,my=(parent.y0+parent.y1)/2;
      std::array<std::ofstream,4> outputs;std::array<size_t,4> ids;
      for(size_t i=0;i<4;i++){
        ids[i]=index.size();auto name=directory/("part_"+std::to_string(ids[i])+".bin");
        index.push_back({name,(i&2)?mx:parent.x0,(i&1)?my:parent.y0,(i&2)?parent.x1:mx,(i&1)?parent.y1:my,0,{}});
        outputs[i].open(name,std::ios::binary);if(!outputs[i])throw std::runtime_error("Cannot create CSF disk index");
      }
      std::ifstream input(parent.file,std::ios::binary);if(!input)throw std::runtime_error("Cannot read CSF bucket index");uint64_t remaining=parent.count;
      while(remaining){check_cancel(req);auto n=size_t(std::min<uint64_t>(remaining,batch.size())),bytes=n*sizeof(Record);
        if(!input.read(reinterpret_cast<char*>(batch.data()),std::streamsize(bytes)))throw std::runtime_error("Truncated CSF bucket index");remaining-=n;readBytes+=bytes;
        for(size_t i=0;i<n;i++){auto& r=batch[i];size_t child=(r.x>=mx?2:0)+(r.y>=my?1:0);outputs[child].write(reinterpret_cast<const char*>(&r),sizeof(r));index[ids[child]].count++;}
      }
      input.close();
      for(size_t i=0;i<4;i++){outputs[i].close();if(!outputs[i])throw std::runtime_error("Cannot finish CSF disk index; check free disk space");if(index[ids[i]].count)index[id].children.push_back(ids[i]);else fs::remove(index[ids[i]].file);}
      fs::remove(parent.file);
      if(!(id%128))progress("index",id,index.size());
    }
  }
  std::optional<std::vector<Record>> load(const Tile& t,double halo,size_t limit,const J& req,uint64_t& readBytes)const{
    auto lo=key(t.x0-halo,t.y0-halo),hi=key(t.x1+halo,t.y1+halo);std::vector<Record> result;bool overflow=false,hasCore=false;
    std::array<Record,4096> batch;
    for(auto x=lo.first;x<=hi.first;x++)for(auto y=lo.second;y<=hi.second;y++){
      auto found=roots.find({x,y});if(found==roots.end())continue;std::vector<size_t> pending{found->second};
      while(!pending.empty()){
      check_cancel(req);auto& leaf=index.at(pending.back());pending.pop_back();
      if(leaf.x1<t.x0-halo||leaf.x0>t.x1+halo||leaf.y1<t.y0-halo||leaf.y0>t.y1+halo)continue;
      if(!leaf.children.empty()){pending.insert(pending.end(),leaf.children.begin(),leaf.children.end());continue;}
      std::ifstream input(leaf.file,std::ios::binary);if(!input)throw std::runtime_error("Cannot read CSF bucket");
      uint64_t remaining=leaf.count;
      while(remaining){check_cancel(req);auto n=size_t(std::min<uint64_t>(remaining,batch.size()));auto bytes=n*sizeof(Record);
        if(!input.read(reinterpret_cast<char*>(batch.data()),std::streamsize(bytes)))throw std::runtime_error("Truncated CSF bucket");remaining-=n;readBytes+=bytes;
        for(size_t i=0;i<n;i++){auto& r=batch[i];if(r.x<t.x0-halo||r.x>t.x1+halo||r.y<t.y0-halo||r.y>t.y1+halo)continue;
          if(r.x>=t.x0&&r.x<t.x1&&r.y>=t.y0&&r.y<t.y1)hasCore=true;
          if(!overflow&&result.size()>=limit){overflow=true;std::vector<Record>().swap(result);}
          if(!overflow)result.push_back(r);
        }
      }
      }
    }
    if(!hasCore)return std::vector<Record>{};if(overflow)return std::nullopt;return result;
  }
};

// Bounded write-back cache: 32 pages of 64K labels (8 MiB), regardless of source
// node size. Duplicate core ownership is rejected even after a page is evicted.
struct LabelWriter {
  static constexpr uint64_t pageSize=65536;
  fs::path output;std::vector<SourceNode>& nodes;const J& req;uint64_t clock=0;
  struct Page { std::vector<uint32_t> labels;uint64_t used; };
  std::map<Key,Page> pages;
  fs::path file(uint32_t node)const{return output/"nodes"/(nodes.at(node).key+".u32");}
  void flush(Key key){auto it=pages.find(key);std::fstream f(file(uint32_t(key.first)),std::ios::binary|std::ios::in|std::ios::out);
    f.seekp(std::streamoff(uint64_t(key.second)*pageSize*4));f.write(reinterpret_cast<const char*>(it->second.labels.data()),std::streamsize(it->second.labels.size()*4));f.close();
    if(!f)throw std::runtime_error("Cannot merge CSF labels; check free disk space");pages.erase(it);
  }
  void put(const Record& r,uint32_t label){
    auto& node=nodes.at(r.node);if(r.index>=node.count)throw std::runtime_error("CSF point index outside source node");
    if(!node.written){std::ofstream f(file(r.node),std::ios::binary);std::array<uint32_t,pageSize> zeros{};
      for(uint64_t i=0;i<node.count;i+=pageSize){check_cancel(req);f.write(reinterpret_cast<const char*>(zeros.data()),std::streamsize(std::min(pageSize,node.count-i)*4));}
      f.close();if(!f)throw std::runtime_error("Cannot initialize CSF labels; check free disk space");node.written=true;
    }
    Key k{r.node,r.index/pageSize};
    if(!pages.contains(k)){
      if(pages.size()>=32){auto old=std::min_element(pages.begin(),pages.end(),[](auto& a,auto& b){return a.second.used<b.second.used;});flush(old->first);}
      auto& page=pages[k];page.labels.resize(size_t(std::min(pageSize,node.count-uint64_t(k.second)*pageSize)));
      std::ifstream f(file(r.node),std::ios::binary);f.seekg(std::streamoff(uint64_t(k.second)*pageSize*4));if(!f.read(reinterpret_cast<char*>(page.labels.data()),std::streamsize(page.labels.size()*4)))throw std::runtime_error("Cannot read CSF label page");
    }
    auto& page=pages.at(k);page.used=++clock;auto& value=page.labels.at(size_t(r.index%pageSize));if(value)throw std::runtime_error("Duplicate CSF core point");value=label;
  }
  J finish(){while(!pages.empty()){check_cancel(req);flush(pages.begin()->first);}J result=J::array();for(auto& node:nodes)if(node.written)result.push_back({{"nodeKey",node.key},{"pointCount",node.count},{"labels","nodes/"+node.key+".u32"}});return result;}
};
struct Solution {std::vector<uint8_t> labels;uint64_t clothNodes;};
Solution solve(const std::vector<Record>& records,double resolution,double threshold,int rigid,bool smooth,bool aligned,const J& req,uint64_t done,uint64_t total){
  csf::PointCloud points;points.reserve(records.size());V3 min{inf,inf,inf},max{-inf,-inf,-inf};
  // Translate each tile in Z as well: upstream finite sentinels must remain local.
  double z0=records.front().z;
  for(size_t i=0;i<records.size();i++){if(!(i%65536))check_cancel(req);auto& r=records[i];points.emplace_back(r.x,z0-r.z,r.y);V3 v{r.x,r.y,r.z-z0};for(int k=0;k<3;k++){min[k]=std::min(min[k],v[k]);max[k]=std::max(max[k],v[k]);}}
  if(aligned)for(int k=0;k<2;k++)min[k]=std::floor(min[k]/resolution)*resolution;
  double w=std::floor((max[0]-min[0])/resolution)+4,h=std::floor((max[1]-min[1])/resolution)+4;
  if(!std::isfinite(w*h)||w*h>clothLimit)throw std::runtime_error("CSF tile exceeds 1000000 cloth nodes");
  Cloth cloth(Vec3(min[0]-2*resolution,-min[2]+.05,min[1]-2*resolution),int(w),int(h),resolution,resolution,.3,9999,rigid,.65);
  auto report=[&](const char* phase,uint64_t i,uint64_t n){event({{"type","progress"},{"phase",phase},{"done",i},{"total",n},{"tileDone",done},{"tileTotal",total}});};
  report("rasterize",0,points.size());rasterize(cloth,points,req);cloth.addForce(Vec3(0,-.2,0)*(.65*.65));
  for(int i=0;i<500;i++){check_cancel(req);double diff=cloth.timeStep();cloth.terrCollision();if(!(i%10))report("simulate",i,500);if(diff!=0&&diff<.005)break;}
  check_cancel(req);if(smooth)cloth.movableFilter();check_cancel(req);
  std::vector<int> ground,nonGround;c2cdist classifier(threshold);classifier.calCloud2CloudDist(cloth,points,ground,nonGround);check_cancel(req);
  std::vector<uint8_t> labels(points.size(),2);for(auto i:ground)labels.at(size_t(i))=1;return {std::move(labels),uint64_t(cloth.getSize())};
}
}
J run_csf(Cloud& cloud,const J& req){
  const auto& p=req.at("parameters");double resolution=p.value("resolution",2.),threshold=p.value("threshold",.5),unit=p.value("metersPerUnit",1.);
  int rigid=p.value("rigidness",2);bool smooth=p.value("smoothSlope",false);std::string mode=p.value("processing",std::string("auto"));
  double tileSize=p.value("tileSize",256.),buffer=p.value("tileBuffer",20.);int pointLimit=p.value("maxTilePoints",2000000);
  if(!std::isfinite(resolution)||resolution<.05||resolution>100||!std::isfinite(threshold)||threshold<=0||threshold>20||rigid<1||rigid>3||
    (unit!=1.&&unit!=.3048)||(mode!="auto"&&mode!="tiled")||!std::isfinite(tileSize)||tileSize<16||tileSize>4096||!std::isfinite(buffer)||buffer<0||buffer>100||pointLimit<1000||pointLimit>10000000)throw std::runtime_error("Invalid CSF parameters");
  const auto started=std::chrono::steady_clock::now();Region scope(req.at("input").value("scope",J()));auto categories=req.at("input").value("categories",J());
  PointQuery query(req.at("input").value("query",J()));
  double halo=std::ceil(std::max(buffer,8*resolution)/resolution)*resolution;
  // Leave room for both halos, alignment and the cloth's boundary padding.
  double coreCells=std::min(std::max(1.,std::floor(tileSize/resolution)),std::floor(std::sqrt(double(clothLimit)))-2*std::ceil(halo/resolution)-8);
  if(coreCells<1)throw std::runtime_error("CSF buffer exceeds cloth budget; increase resolution or reduce buffer");
  double step=coreCells*resolution;
  const auto output=path(req.at("output").at("directory"));fs::create_directories(output/"nodes");Workspace workspace(output);Buckets buckets{workspace.directory,step};
  std::vector<SourceNode> sources;std::map<std::string,uint32_t> sourceIds;std::vector<Record> small;
  V3 origin{},min{inf,inf,inf},max{-inf,-inf,-inf};uint64_t eligible=0;bool tiled=mode=="tiled";
  cloud.scan([&](Point& pt){
    if(!query.hit(cloud,pt)||(!categories.is_null()&&!contains(categories,pt.category)))return;
    if(!eligible)origin=pt.xyz;V3 v{};for(int k=0;k<3;k++){v[k]=(pt.xyz[k]-origin[k])*unit;if(!std::isfinite(v[k])||std::abs(v[k])>1e8)throw std::runtime_error("Invalid CSF coordinate extent");min[k]=std::min(min[k],v[k]);max[k]=std::max(max[k],v[k]);}
    if(!sourceIds.contains(pt.nodeKey)){if(sources.size()>=1000000||pt.nodeCount>100000000)throw std::runtime_error("CSF source hierarchy exceeds asset limits");sourceIds[pt.nodeKey]=uint32_t(sources.size());sources.push_back({pt.nodeKey,pt.nodeCount});}
    Record r{v[0],v[1],v[2],sourceIds.at(pt.nodeKey),uint32_t(pt.pointIndex)};eligible++;
    if(!tiled&&(eligible>uint64_t(pointLimit)||max[0]-min[0]>step||max[1]-min[1]>step)){
      tiled=true;for(size_t i=0;i<small.size();i++){if(!(i%65536))check_cancel(req);buckets.add(small[i]);}std::vector<Record>().swap(small);
    }
    if(tiled)buckets.add(r);else small.push_back(r);
  },req,scope);
  if(!eligible)throw std::runtime_error("CSF has no eligible points");buckets.finish();
  LabelWriter writer{output,sources,req};J preview=J::array();uint64_t grounds=0,others=0,written=0,tiles=0,splits=0,peakPoints=0,peakCloth=0,readBytes=0;
  uint64_t sampleStep=std::max<uint64_t>(1,(eligible+11999)/12000);
  auto write=[&](const Record& r,uint32_t label){writer.put(r,label);if(label==1)grounds++;else others++;if(!(written%sampleStep))preview.push_back({double(float(r.x/unit+origin[0])),double(float(r.y/unit+origin[1])),double(float(r.z/unit+origin[2])),label});written++;};
  if(!tiled){auto result=solve(small,resolution,threshold,rigid,smooth,false,req,0,1);peakPoints=small.size();peakCloth=result.clothNodes;for(size_t i=0;i<small.size();i++){if(!(i%65536))check_cancel(req);write(small[i],result.labels[i]);}tiles=1;}
  else {
    buckets.refine(size_t(pointLimit),resolution,req,readBytes);
    std::vector<Tile> pending;for(auto& [key,count]:buckets.counts)pending.push_back({key.first*step,key.second*step,(key.first+1)*step,(key.second+1)*step});
    while(!pending.empty()){
      check_cancel(req);auto t=pending.back();pending.pop_back();auto records=buckets.load(t,halo,size_t(pointLimit),req,readBytes);
      if(!records){
        if(t.depth>=24||std::max(t.x1-t.x0,t.y1-t.y0)<=resolution)throw std::runtime_error("CSF tile halo exceeds point budget after subdivision; reduce input density or select a smaller region");
        if(++splits+buckets.counts.size()>bucketLimit)throw std::runtime_error("CSF exceeds adaptive tile budget; select a smaller region");
        auto a=t,b=t;a.depth=b.depth=t.depth+1;
        if(t.x1-t.x0>=t.y1-t.y0){a.x1=b.x0=(t.x0+t.x1)/2;}else{a.y1=b.y0=(t.y0+t.y1)/2;}
        pending.push_back(b);pending.push_back(a);continue;
      }
      bool hasCore=std::any_of(records->begin(),records->end(),[&](auto& r){return r.x>=t.x0&&r.x<t.x1&&r.y>=t.y0&&r.y<t.y1;});
      if(!hasCore)continue;
      auto result=solve(*records,resolution,threshold,rigid,smooth,true,req,tiles,tiles+pending.size()+1);
      peakPoints=std::max<uint64_t>(peakPoints,records->size());peakCloth=std::max(peakCloth,result.clothNodes);
      for(size_t i=0;i<records->size();i++){if(!(i%65536))check_cancel(req);auto& r=records->at(i);if(r.x>=t.x0&&r.x<t.x1&&r.y>=t.y0&&r.y<t.y1)write(r,result.labels[i]);}
      tiles++;event({{"type","progress"},{"phase","tiles"},{"done",tiles},{"total",tiles+pending.size()},{"tileDone",tiles},{"tileTotal",tiles+pending.size()},{"classifiedPoints",written},{"eligiblePoints",eligible}});
    }
  }
  if(written!=eligible)throw std::runtime_error("CSF core point coverage mismatch");auto nodes=writer.finish();
  return {{"outputDirectory",utf8(output)},{"instances",2},{"nodes",nodes},{"preview",{{"points",preview}}},
    {"groundPoints",grounds},{"nonGroundPoints",others},{"eligiblePoints",eligible},{"clothNodes",peakCloth},
    {"processing",tiled?"tiled":"whole"},{"tileCount",tiles},{"splitCount",splits},{"tileSize",step},{"tileBuffer",tiled?halo:0.},
    {"peakTilePoints",peakPoints},{"spoolBytes",tiled?eligible*sizeof(Record):0},{"bucketReadBytes",readBytes},
    {"elapsedMs",std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-started).count()},{"peakRssBytes",peak_memory()}};
}
}
