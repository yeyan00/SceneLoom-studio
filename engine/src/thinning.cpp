#include "thinning.hpp"
#include <tuple>

namespace sl {
namespace {
uint64_t identity_hash(const std::string& node,uint64_t index,uint32_t seed){
  uint64_t h=14695981039346656037ull;auto byte=[&](uint8_t b){h=(h^b)*1099511628211ull;};
  for(unsigned char c:node)byte(c);byte(0);for(int k=0;k<8;k++)byte(uint8_t(index>>(k*8)));for(int k=0;k<4;k++)byte(uint8_t(seed>>(k*8)));
  h=(h^(h>>30))*0xbf58476d1ce4e5b9ull;h=(h^(h>>27))*0x94d049bb133111ebull;return h^(h>>31);
}
struct Record {
  uint64_t group=0,index=0;std::array<int64_t,3> voxel{};double distance=0;std::string node;uint8_t category=0;std::vector<uint8_t> bytes;
};
bool key_less(const Record& a,const Record& b){return std::tie(a.group,a.voxel)<std::tie(b.group,b.voxel);}
bool same_key(const Record& a,const Record& b){return a.group==b.group&&a.voxel==b.voxel;}
bool less(const Record& a,const Record& b){if(key_less(a,b))return true;if(key_less(b,a))return false;return std::tie(a.distance,a.node,a.index)<std::tie(b.distance,b.node,b.index);}
void write(std::ostream& f,const Record& r){uint16_t length=uint16_t(r.node.size());
  f.write(reinterpret_cast<const char*>(&r.group),8);f.write(reinterpret_cast<const char*>(r.voxel.data()),24);f.write(reinterpret_cast<const char*>(&r.distance),8);f.write(reinterpret_cast<const char*>(&r.index),8);f.write(reinterpret_cast<const char*>(&length),2);f.write(r.node.data(),length);f.put(char(r.category));f.write(reinterpret_cast<const char*>(r.bytes.data()),std::streamsize(r.bytes.size()));if(!f)throw std::runtime_error("Cannot write thinning spool; check disk space");
}
bool read(std::istream& f,Record& r,int stride){
  if(!f.read(reinterpret_cast<char*>(&r.group),8)){if(f.eof()&&f.gcount()==0)return false;throw std::runtime_error("Truncated thinning run");}
  uint16_t length=0;f.read(reinterpret_cast<char*>(r.voxel.data()),24);f.read(reinterpret_cast<char*>(&r.distance),8);f.read(reinterpret_cast<char*>(&r.index),8);f.read(reinterpret_cast<char*>(&length),2);if(length>256)throw std::runtime_error("Thinning source identity too long");r.node.resize(length);r.bytes.resize(stride);f.read(r.node.data(),length);r.category=uint8_t(f.get());f.read(reinterpret_cast<char*>(r.bytes.data()),stride);if(!f)throw std::runtime_error("Truncated thinning run");return true;
}
}
struct ExportSampler::Impl {
  Cloud& cloud;J req,parameters;fs::path directory;Visit visit;std::string method;std::vector<Record> buffer;std::vector<fs::path> runs;uint64_t memory=0,used=0,serial=0,input=0,kept=0,sortRuns=0;double size=1,ratio=1;uint32_t seed=0;V3 origin{};
  Impl(Cloud& c,const J& r,const fs::path& base,Visit v):cloud(c),req(r),parameters(r.at("parameters").value("thinning",J{{"method","none"}})),visit(std::move(v)){
    method=parameters.value("method","none");if(method=="none")return;if(parameters.at("version")!=1)throw std::runtime_error("Invalid thinning version");
    if(method=="random"){ratio=parameters.at("ratio");const auto& s=parameters.at("seed");if(!s.is_number_integer()||s.get<double>()<0||s.get<double>()>4294967295.)throw std::runtime_error("Invalid thinning seed");seed=s.get<uint32_t>();if(!std::isfinite(ratio)||ratio<0||ratio>1)throw std::runtime_error("Invalid thinning ratio");return;}
    if(method!="voxel")throw std::runtime_error("Invalid thinning method");size=parameters.at("size");origin=parameters.at("origin").get<V3>();const auto& budget=parameters.at("memoryMiB");if(!budget.is_number_integer()||budget.get<double>()<64||budget.get<double>()>1024)throw std::runtime_error("Invalid thinning budget");memory=budget.get<uint64_t>();if(!std::isfinite(size)||size<=0)throw std::runtime_error("Invalid voxel parameters");for(double coordinate:origin)if(!std::isfinite(coordinate))throw std::runtime_error("Invalid voxel origin");memory=memory*1024*1024/2;
    directory=base/".thinning";if(!fs::create_directory(directory))throw std::runtime_error("Thinning workspace already exists");
  }
  ~Impl(){if(!directory.empty()){std::error_code ec;fs::remove_all(directory,ec);}}
  fs::path next(){return directory/(std::to_string(serial++)+".bin");}
  void emit(Record& r){Point pt;pt.nodeKey=r.node;pt.pointIndex=r.index;pt.category=r.category;pt.bytes=r.bytes.data();for(int k=0;k<3;k++){pt.xyz[k]=le<int32_t>(pt.bytes+cloud.pos+k*4)*cloud.scale[k];pt.local[k]=double(float(pt.xyz[k]));}visit(pt,r.group);kept++;}
  void flush(){if(buffer.empty())return;if(runs.size()>=4096)throw std::runtime_error("Thinning run catalog budget exceeded");uint64_t comparisons=0;std::sort(buffer.begin(),buffer.end(),[&](const Record& a,const Record& b){if((++comparisons&1048575)==0)check_cancel(req);return less(a,b);});auto file=next();std::ofstream f(file,std::ios::binary);for(size_t i=0;i<buffer.size();i++){if((i&4095)==0)check_cancel(req);if(!i||!same_key(buffer[i-1],buffer[i]))write(f,buffer[i]);}f.close();if(!f)throw std::runtime_error("Cannot finish thinning spool");runs.push_back(file);buffer.clear();used=0;}
  void add(Point& pt,uint64_t group){input++;if(method=="none"||(method=="random"&&(ratio==1||(ratio>0&&double(identity_hash(pt.nodeKey,pt.pointIndex,seed)>>11)/9007199254740992.<ratio)))){visit(pt,group);kept++;return;}if(method=="random")return;
    Record record;record.group=group;record.node=pt.nodeKey;record.index=pt.pointIndex;record.category=uint8_t(pt.category);if(record.node.size()>256)throw std::runtime_error("Thinning source identity too long");
    for(int k=0;k<3;k++){double q=((pt.xyz[k]+cloud.offset[k])-origin[k])/size;if(!std::isfinite(q)||std::abs(q)>=4503599627370496.)throw std::runtime_error("Voxel coordinate exceeds precise grid range; increase voxel size or change origin");double cell=std::floor(q);record.voxel[k]=int64_t(cell);double d=q-cell-.5;record.distance+=d*d;}
    uint64_t cost=sizeof(Record)+uint64_t(cloud.stride)+record.node.size()+192;if(used+cost>memory)flush();record.bytes.assign(pt.bytes,pt.bytes+cloud.stride);used+=cost;buffer.push_back(std::move(record));
  }
  J finish(){if(method=="voxel"){
    flush();sortRuns=runs.size();std::vector<Record>().swap(buffer);while(runs.size()>1){progress("merge-voxels",0,runs.size());std::vector<fs::path> merged;
      for(size_t first=0;first<runs.size();first+=32){check_cancel(req);size_t end=std::min(first+32,runs.size());auto file=next();std::ofstream out(file,std::ios::binary);
        struct Item{Record record;size_t stream;};auto greater=[](const Item& a,const Item& b){return less(b.record,a.record);};std::priority_queue<Item,std::vector<Item>,decltype(greater)> queue(greater);std::vector<std::ifstream> streams;streams.reserve(end-first);
        for(size_t i=first;i<end;i++){streams.emplace_back(runs[i],std::ios::binary);if(!streams.back())throw std::runtime_error("Cannot read thinning run");Record r;if(read(streams.back(),r,cloud.stride))queue.push({std::move(r),i-first});}
        Record previous;bool have=false;uint64_t visited=0;while(!queue.empty()){auto item=queue.top();queue.pop();if(!have||!same_key(previous,item.record)){write(out,item.record);previous.group=item.record.group;previous.voxel=item.record.voxel;have=true;}Record r;if(read(streams[item.stream],r,cloud.stride))queue.push({std::move(r),item.stream});if((++visited&4095)==0)check_cancel(req);}
        out.close();if(!out)throw std::runtime_error("Cannot finish thinning merge");streams.clear();for(size_t i=first;i<end;i++)fs::remove(runs[i]);merged.push_back(file);
      }runs=std::move(merged);
    }
    if(!runs.empty()){std::ifstream f(runs.front(),std::ios::binary);if(!f)throw std::runtime_error("Cannot read reduced points");Record r;while(read(f,r,cloud.stride)){if((kept&4095)==0){check_cancel(req);progress("write-representatives",kept,input);}emit(r);}}
  }check_cancel(req);return {{"parameters",parameters},{"inputPoints",input},{"retainedPoints",kept},{"sortRuns",sortRuns},{"grouping","per-output-group"},{"identity","source-node-and-index"},{"algorithmVersion",1},{"randomRule","fnv1a64-node-zero-indexLE64-seedLE32-splitmix64-top53-less-than-ratio"},{"voxelRule","floor-source-XYZ-minus-origin; nearest-center; tie-node-lexicographic-then-index"}};}
};
ExportSampler::ExportSampler(Cloud& c,const J& r,const fs::path& base,Visit v):impl(std::make_unique<Impl>(c,r,base,std::move(v))){}
ExportSampler::~ExportSampler()=default;
void ExportSampler::add(Point& pt,uint64_t group){impl->add(pt,group);}
J ExportSampler::finish(){return impl->finish();}
J scan_export_points(Cloud& cloud,const J& req,const PointQuery& query,const std::function<void(Point&)>& visit){uint64_t deleted=0;ExportSampler sampler(cloud,req,path(req.at("output").at("file")).parent_path(),[&](Point& pt,uint64_t){visit(pt);});cloud.scan([&](Point& pt){if(pt.deleted){deleted++;return;}if(query.hit(cloud,pt))sampler.add(pt);},req);auto result=sampler.finish();result["deletedPoints"]=deleted;return result;}
}
