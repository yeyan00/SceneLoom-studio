#include "common.hpp"
#include "thinning.hpp"
#include <list>

namespace sl {
namespace {
struct Group {uint64_t count=0;std::string name;J section;uint64_t input=0;};
struct Spools {
  fs::path directory;std::map<uint64_t,std::ofstream> streams;std::map<uint64_t,Group> groups;std::list<uint64_t> recent;std::map<uint64_t,std::list<uint64_t>::iterator> positions;
  fs::path file(uint64_t id)const{return directory/(std::to_string(id)+".bin");}
  void close(){for(auto& [id,f]:streams){f.close();if(!f)throw std::runtime_error("Cannot finish batch spool");}streams.clear();}
  void add(uint64_t id,const std::vector<uint8_t>& bytes){
    if(!streams.contains(id)){if(streams.size()>=32){auto oldest=recent.back();auto it=streams.find(oldest);it->second.close();if(!it->second)throw std::runtime_error("Cannot finish batch spool");streams.erase(it);positions.erase(oldest);recent.pop_back();}streams[id].open(file(id),std::ios::binary|std::ios::app);recent.push_front(id);positions[id]=recent.begin();}
    else recent.splice(recent.begin(),recent,positions.at(id));
    auto& f=streams.at(id);f.write(reinterpret_cast<const char*>(bytes.data()),std::streamsize(bytes.size()));if(!f)throw std::runtime_error("Cannot write batch spool; check free disk space");
    groups.at(id).count++;
  }
};
struct Cleanup {fs::path directory;~Cleanup(){std::error_code ec;fs::remove_all(directory,ec);}};
}
J run_batch_export(Cloud& cloud,const J& req){
  auto p=req.at("parameters").at("batch");std::string by=p.at("groupBy"),format=p.at("format"),prefix=p.at("prefix");
  if((by!="classification"&&by!="sections")||(format!="las"&&format!="laz"&&format!="csv")||prefix.empty()||prefix.size()>240||prefix.find_first_of("/\\.:")!=std::string::npos)throw std::runtime_error("Invalid batch parameters");
  auto output=path(req.at("output").at("directory"));fs::create_directories(output);auto work=output/".spools";if(!fs::create_directory(work))throw std::runtime_error("Batch workspace already exists");Cleanup cleanup{work};
  Spools spools{work};PointQuery query(req.at("input").value("query",J()));auto section=req.at("parameters").value("section",J());
  J meta=cloud.meta;int category=cloud.classification,stride=cloud.stride;
  if(category<0){category=stride++;meta["attributes"].push_back({{"name","classification"},{"type","uint8"},{"size",1},{"numElements",1},{"elementSize",1}});}
  uint64_t count=0;double start=0,step=0,width=0,scale=1;std::array<double,16> matrix{};std::array<double,2> a{},u{};double length=0,aspect=1;
  if(by=="sections"){
    count=p.at("count");start=p.at("start");step=p.at("step");width=p.at("width");if(count<1||count>10000||!std::isfinite(start)||!std::isfinite(step)||!std::isfinite(width)||step<=0||width<=0)throw std::runtime_error("Invalid batch section count");
    matrix=section.at("matrix").get<decltype(matrix)>();a=section.at("a").get<decltype(a)>();auto b=section.at("b").get<decltype(a)>();length=std::hypot(b[0]-a[0],b[1]-a[1]);u={(b[0]-a[0])/length,(b[1]-a[1])/length};aspect=section.at("aspect");scale=section.at("scale");
    for(uint64_t i=0;i<count;i++){auto part=section;part["displacement"]=(start+i*step)/scale;part["width"]=width/scale;spools.groups[i]={0,prefix+"_section_"+std::to_string(i+1),part};}
  }
  uint64_t matched=0,assignments=0;std::vector<uint8_t> bytes(size_t(stride),uint8_t(0));
  ExportSampler sampler(cloud,req,work,[&](Point& pt,uint64_t id){
    std::memcpy(bytes.data(),pt.bytes,cloud.stride);
    bytes.at(category)=uint8_t(pt.category);
     spools.add(id,bytes);
  });
  cloud.scan([&](Point& pt){if(!query.hit(cloud,pt))return;matched++;
    if(by=="sections"){
      double x=pt.xyz[0],y=pt.xyz[1],z=pt.xyz[2],w=matrix[3]*x+matrix[7]*y+matrix[11]*z+matrix[15];if(w<=0)return;
      double qx=(matrix[0]*x+matrix[4]*y+matrix[8]*z+matrix[12])/w*aspect-a[0],qy=(matrix[1]*x+matrix[5]*y+matrix[9]*z+matrix[13])/w-a[1];
      double along=qx*u[0]+qy*u[1],across=(-qx*u[1]+qy*u[0])*scale;if(along<0||along>length)return;
      if(!std::isfinite(across)||!std::isfinite(along))return;
      double lowerIndex=std::ceil((across-width/2-start)/step)-1,upperIndex=std::floor((across+width/2-start)/step)+1;
      if(lowerIndex>double(count-1)||upperIndex<0)return;
      int64_t lo=int64_t(std::clamp(lowerIndex,0.,double(count-1))),hi=int64_t(std::clamp(upperIndex,0.,double(count-1)));
      for(auto i=lo;i<=hi;i++){if((i&255)==0)check_cancel(req);double center=start+double(i)*step,lower=center-width/2,upper=center+width/2;bool hit=across>=lower&&(across<upper||(uint64_t(i)==count-1&&across<=upper));if(hit){spools.groups.at(uint64_t(i)).input++;sampler.add(pt,uint64_t(i));assignments++;}}
    }else{
      uint64_t id=uint64_t(pt.category);
      if(!spools.groups.contains(id)){if(spools.groups.size()>=10000)throw std::runtime_error("Batch exceeds 10000 groups");spools.groups[id]={0,prefix+"_"+by+"_"+std::to_string(id),section};}spools.groups.at(id).input++;sampler.add(pt,id);assignments++;
    }
  },req);auto thinning=sampler.finish();spools.close();uint64_t scanned=cloud.count,sourceNodes=cloud.nodes;
  J outputs=J::array();size_t completed=0;
  for(auto& [id,group]:spools.groups){
    check_cancel(req);if(!group.count){outputs.push_back({{"name",group.name},{"points",0},{"inputPoints",group.input},{"skipped",true},{"reason",group.input?"empty-after-thinning":"empty-range"}});continue;}
    auto folder=work/"group";fs::create_directory(folder);Cleanup groupCleanup{folder};fs::rename(spools.file(id),folder/"octree.bin");
    // Synthetic bounded nodes reference consecutive spool ranges; the writer
    // streams them without loading an entire group or rescanning the source.
    uint64_t nodeCount=(group.count+99999999)/100000000;if(nodeCount>1000000)throw std::runtime_error("Batch group exceeds hierarchy catalog budget");
    auto metadata=meta;metadata["points"]=group.count;metadata["hierarchy"]["firstChunkSize"]=nodeCount*22;metadata["encoding"]="UNCOMPRESSED";write_json(folder/"metadata.json",metadata);
    std::ofstream h(folder/"hierarchy.bin",std::ios::binary);uint64_t remaining=group.count,offset=0;
    for(uint64_t n=0;n<nodeCount;n++){std::array<uint8_t,22> hierarchy{};uint64_t firstChild=n*8+1;hierarchy[0]=firstChild<nodeCount?0:1;for(int child=0;child<8;child++)if(firstChild+child<nodeCount)hierarchy[1]|=uint8_t(1<<child);
      uint32_t points=uint32_t(std::min<uint64_t>(remaining,100000000));uint64_t size=uint64_t(points)*stride;std::memcpy(hierarchy.data()+2,&points,4);std::memcpy(hierarchy.data()+6,&offset,8);std::memcpy(hierarchy.data()+14,&size,8);h.write(reinterpret_cast<const char*>(hierarchy.data()),22);remaining-=points;offset+=size;}
    h.close();if(!h)throw std::runtime_error("Cannot write batch hierarchy");
    Cloud part(J{{"folder",utf8(folder)},{"metadata",metadata},{"operations",J::array()}});auto request=req;request["input"]={{"folder",utf8(folder)},{"metadata",metadata},{"operations",J::array()}};
    request["parameters"]={{"format",format},{"section",group.section}};request["output"]["file"]=utf8(output/(group.name+"."+format));
    auto result=run_export(part,request);result["thinning"]={{"parameters",thinning.at("parameters")},{"inputPoints",group.input},{"retainedPoints",group.count},{"algorithmVersion",1}};result["file"]=group.name+"."+format;outputs.push_back(result);progress("write-groups",++completed,spools.groups.size());
  }
  return {{"outputs",outputs},{"thinning",thinning},{"scannedPoints",scanned},{"sourceNodes",sourceNodes},{"sourceScans",1},{"matchedPoints",matched},{"assignedPoints",assignments},{"overlap",p.value("overlap",false)},{"peakRssBytes",peak_memory()}};
}
}
