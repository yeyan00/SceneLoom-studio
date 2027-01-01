#include "common.hpp"
using namespace sl;
namespace sl {
namespace {
bool inside_polygon(double x,double y,const std::vector<std::array<double,2>>& polygon) {
  bool inside=false;
  for(size_t i=0,j=polygon.size()-1;i<polygon.size();j=i++) {
    auto u=polygon[i],v=polygon[j];double cross=(x-u[0])*(v[1]-u[1])-(y-u[1])*(v[0]-u[0]);
    if(std::abs(cross)<1e-10&&x>=std::min(u[0],v[0])-1e-10&&x<=std::max(u[0],v[0])+1e-10&&y>=std::min(u[1],v[1])-1e-10&&y<=std::max(u[1],v[1])+1e-10)return true;
    if((u[1]>y)!=(v[1]>y)&&x<(v[0]-u[0])*(y-u[1])/(v[1]-u[1])+u[0])inside=!inside;
  }
  return inside;
}
}
Selection::Selection(const J& j) {
  kind=j.value("kind","screen");
  if(kind=="pointMask"){predicate=j.at("mask");return;}
  if(kind=="region"){region=Region(j.at("region"));return;}
  if(kind=="predicate"){predicate=j;return;}
  if(kind=="section"){
    section=j.at("section");sectionPolygon=j.value("polygon",J());
    m=section.at("matrix").get<decltype(m)>();sectionStart=section.at("a").get<decltype(sectionStart)>();
    auto end=section.at("b").get<decltype(sectionStart)>();sectionLength=std::hypot(end[0]-sectionStart[0],end[1]-sectionStart[1]);
    sectionUnit={(end[0]-sectionStart[0])/sectionLength,(end[1]-sectionStart[1])/sectionLength};
    sectionWidth=section.at("width");sectionAspect=section.at("aspect");sectionScale=section.at("scale");sectionDisplacement=section.at("displacement");
    if(!sectionPolygon.is_null())polygon=sectionPolygon.get<decltype(polygon)>();
    if(j.contains("brush"))sectionBrush=std::make_unique<Selection>(j.at("brush"));return;
  }
  if(kind=="union"||kind=="intersection"||kind=="difference"){a=std::make_unique<Selection>(j.at("children").at(0));b=std::make_unique<Selection>(j.at("children").at(1));return;}
  m=j.at("matrix").get<std::array<double,16>>();
  if(kind=="brush"){samples=j.at("samples").get<decltype(samples)>();vw=j.at("viewport").at(0);vh=j.at("viewport").at(1);}
  else polygon=j.at("polygon").get<decltype(polygon)>();
  for(const auto& sample:samples){
    double r=sample[2]+.001;
    brushLeft=std::min(brushLeft,sample[0]-r);brushRight=std::max(brushRight,sample[0]+r);
    brushTop=std::min(brushTop,sample[1]-r);brushBottom=std::max(brushBottom,sample[1]+r);
  }
  if(j.contains("depth")&&!j.at("depth").is_null()){depth=true;near=j.at("depth").at(0);far=j.at("depth").at(1);}
}
bool Selection::within(double x,double y,double z)const {
  if(a){if(kind=="union")return a->within(x,y,z)||b->within(x,y,z);if(kind=="intersection")return a->within(x,y,z)&&b->within(x,y,z);return a->within(x,y,z);}
  if(!depth)return true;double w=m[3]*x+m[7]*y+m[11]*z+m[15];if(w<=0)return false;double p=(m[2]*x+m[6]*y+m[10]*z+m[14])/w;return p>=near&&p<=far;
}
bool Selection::hit(double x,double y,double z,const Reader& read)const{return test(x,y,z,read)==1;}
int Selection::test(double x,double y,double z,const Reader& read)const {
  if(kind=="pointMask"){if(!read)return 0;auto value=read(J{{"mask",predicate}});return value.is_boolean()&&value.get<bool>();}
  if(kind=="region")return region.hit(x,y,z);
  if(kind=="section"){
    if(read){x=read({{"field","local.X"},{"type","double"}}).get<double>();y=read({{"field","local.Y"},{"type","double"}}).get<double>();z=read({{"field","local.Z"},{"type","double"}}).get<double>();}
    double w=m[3]*x+m[7]*y+m[11]*z+m[15];if(w<=0)return 0;
    double qx=(m[0]*x+m[4]*y+m[8]*z+m[12])/w*sectionAspect-sectionStart[0],qy=(m[1]*x+m[5]*y+m[9]*z+m[13])/w-sectionStart[1];
    double along=qx*sectionUnit[0]+qy*sectionUnit[1],across=-qx*sectionUnit[1]+qy*sectionUnit[0]-sectionDisplacement;
    if(along<0||along>sectionLength||std::abs(across)>sectionWidth/2)return 0;
    if(sectionBrush&&!sectionBrush->hit(along*sectionScale,0,z))return 0;
    if(sectionPolygon.is_null())return 1;
    double height=read?read({{"field","coordinate.Z"},{"type","double"}}).get<double>():z;
    return inside_polygon(along*sectionScale,height,polygon);
  }
  if(a){int left=a->test(x,y,z,read),right=b->test(x,y,z,read);if(kind=="difference"&&right>=0)right=!right;
    if(kind=="union")return left==1||right==1?1:left<0||right<0?-1:0;
    return left==0||right==0?0:left<0||right<0?-1:1;}
  if(kind=="predicate"){
    bool any=predicate.at("match")=="any",unknown=false;
    for(auto& condition:predicate.at("conditions")){
      J value=read?read(condition):J();if(value.is_null()){unknown=true;continue;}
      std::string type=condition.at("type"),op=condition.at("op");bool hit=false;
      auto evaluate=[&](auto v,auto convert){
        auto& raw=condition.at("value");
        if(op=="in"||op=="notIn"){bool found=false;for(auto& item:raw)if(v==convert(item))found=true;return op=="in"?found:!found;}
        if(op=="between")return v>=convert(raw.at(0))&&v<=convert(raw.at(1));
        auto target=convert(raw);return op=="eq"?v==target:op=="ne"?v!=target:op=="lt"?v<target:op=="le"?v<=target:op=="gt"?v>target:v>=target;
      };
      if(type=="uint64")hit=evaluate(value.get<uint64_t>(),[](const J& j){return std::stoull(j.get<std::string>());});
      else if(type=="int64")hit=evaluate(value.get<int64_t>(),[](const J& j){return std::stoll(j.get<std::string>());});
      else hit=evaluate(value.get<double>(),[](const J& j){return j.get<double>();});
      if(any&&hit)return 1;if(!any&&!hit)return 0;
    }return unknown?-1:any?0:1;
  }
  double w=m[3]*x+m[7]*y+m[11]*z+m[15];if(w<=0)return false;
  double px=(m[0]*x+m[4]*y+m[8]*z+m[12])/w,py=(m[1]*x+m[5]*y+m[9]*z+m[13])/w,pz=(m[2]*x+m[6]*y+m[10]*z+m[14])/w;
  if(pz<near||pz>far)return false;
  if(kind=="brush"){
    px=(px+1)*vw/2;py=(1-py)*vh/2;
    if(px<brushLeft||px>brushRight||py<brushTop||py>brushBottom)return false;
    for(size_t i=0;i<samples.size();i++){auto& u=samples[i?i-1:0];auto& v=samples[i];double dx=v[0]-u[0],dy=v[1]-u[1],dr=v[2]-u[2],qx=px-u[0],qy=py-u[1];double A=dx*dx+dy*dy-dr*dr,B=-2*(qx*dx+qy*dy+u[2]*dr),C=qx*qx+qy*qy-u[2]*u[2],t=A>0?std::clamp(-B/(2*A),0.,1.):0.;if(std::min({C,A+B+C,A*t*t+B*t+C})<=1e-7)return true;}return false;
  }
  return inside_polygon(px,py,polygon);
}
Operation::Operation(const J& j):scope(j.value("scope",J())) {
  type=j.at("type");invert=j.value("invert",false);category=j.value("category",0);
  if(type=="classifyPoints"){auto& a=j.at("pointLabels");pointAsset=path(a.at("directory"));auto manifest=read_json(pointAsset/"manifest.json");if(manifest.at("format")!="sceneloom-point-classification-v1"||manifest.at("sourceRevision")!=a.at("sourceRevision")||manifest.at("labelCount")!=2)throw std::runtime_error("Invalid classification asset");pointNodes=manifest.at("nodes");if(!j.at("nonGroundCategory").is_null())nonGroundCategory=j.at("nonGroundCategory");}
  for(auto& c:j.value("hiddenClasses",J::array()))hidden.at(c.get<size_t>())=true;
  if(j.contains("selection"))selection=std::make_unique<Selection>(j.at("selection"));
  else if(j.contains("matrix")){legacy=true;selection=std::make_unique<Selection>(j);}
  if(j.contains("rangeSelection"))rangeSelection=std::make_unique<Selection>(j.at("rangeSelection"));
}
uint32_t Operation::point_label(const std::string& node,uint64_t index,uint64_t count){
  if(!pointNodes.contains(node))return 0;
  if(labelNode!=node){if(pointNodes.at(node).at("count")!=count||count>100000000)throw std::runtime_error("Point-label node count mismatch");
    auto file=pointAsset/(node+".u32");if(fs::file_size(file)!=count*4)throw std::runtime_error("Point-label node size mismatch");
    pointLabels.resize(size_t(count));std::ifstream f(file,std::ios::binary);f.read(reinterpret_cast<char*>(pointLabels.data()),std::streamsize(count*4));if(!f)throw std::runtime_error("Truncated point-label asset");for(auto label:pointLabels)if(label>2)throw std::runtime_error("Invalid point-label value");labelNode=node;
  }if(index>=pointLabels.size())throw std::runtime_error("Point-label index outside node");auto label=pointLabels[size_t(index)];return label;
}
bool Operation::hit(double x,double y,double z,int cat,const Selection::Reader& read)const {
  if(rangeSelection&&!rangeSelection->hit(x,y,z,read))return false;
  if(hidden.at(cat)||!selection)return false;
  if(!legacy&&(!scope.hit(x,y,z)||(invert&&!selection->within(x,y,z))))return false;
  int h=selection->test(x,y,z,read);return h<0?false:invert?!h:h==1;
}
Cloud::Cloud(const J& input) {
  folder=path(input.at("folder"));meta=read_json(folder/"metadata.json");
  if(meta.at("version")!="2.0"||(meta.value("encoding","DEFAULT")!="DEFAULT"&&meta.value("encoding","")!="UNCOMPRESSED"))throw std::runtime_error("Only uncompressed Potree 2.0 is supported");
  if(input.contains("metadata")&&meta!=input.at("metadata"))throw std::runtime_error("Source metadata changed");
  scale=meta.at("scale").get<V3>();offset=meta.at("offset").get<V3>();for(auto v:scale)if(!std::isfinite(v)||v<=0)throw std::runtime_error("Invalid coordinate scale");
  for(auto& j:meta.at("attributes")){Attribute a{j.at("name"),j.at("type"),stride,j.at("size"),j.value("numElements",1),j};if(a.size<1||a.size>65535||stride>65535-a.size)throw std::runtime_error("Invalid point attribute layout");if(a.name=="position"){if(a.type!="int32"||a.size!=12)throw std::runtime_error("Unsupported position attribute");pos=stride;}if(a.name=="classification")classification=stride;attrs.push_back(a);stride+=a.size;}
  if(pos<0)throw std::runtime_error("Missing position attribute");
  if(auto a=attr("classification"))if(a->type!="uint8"||a->size!=1)throw std::runtime_error("Unsupported classification layout");
  for(auto& j:input.value("operations",J::array()))ops.emplace_back(j);
}
const Attribute* Cloud::attr(const std::string& name)const {for(auto& a:attrs)if(a.name==name)return &a;return nullptr;}
double Cloud::scalar(const Point& p,const Attribute& a,int e)const {
  int n=a.elements;if(n<1||a.size%n)throw std::runtime_error("Invalid numeric attribute");int size=a.size/n;if(e<0||e>=n)throw std::runtime_error("Invalid attribute element");auto b=p.bytes+a.offset+e*size;
  if(a.type=="uint8"&&size==1)return *b;if(a.type=="int8"&&size==1)return le<int8_t>(b);
  if(a.type=="uint16"&&size==2)return le<uint16_t>(b);if(a.type=="int16"&&size==2)return le<int16_t>(b);
  if(a.type=="uint32"&&size==4)return le<uint32_t>(b);if(a.type=="int32"&&size==4)return le<int32_t>(b);
  if(a.type=="uint64"&&size==8)return double(le<uint64_t>(b));if(a.type=="int64"&&size==8)return double(le<int64_t>(b));
  if((a.type=="float"||a.type=="float32")&&size==4)return le<float>(b);if((a.type=="double"||a.type=="float64")&&size==8)return le<double>(b);
  throw std::runtime_error("Unsupported attribute type: "+a.type);
}
J Cloud::query_value(const Point& p,const J& c)const{
  if(c.contains("mask")){
    auto file=path(c.at("mask").at("directory"))/(p.nodeKey+".mask");auto name=utf8(file);
    if(!maskSizes.contains(name)){if(maskSizes.size()>=1024)maskSizes.clear();maskSizes[name]=fs::exists(file)?fs::file_size(file):uint64_t(-1);}
    if(maskSizes.at(name)==uint64_t(-1))return false;
    if(maskSizes.at(name)!=(p.nodeCount+7)/8)throw std::runtime_error("Point-mask node count mismatch");
    constexpr uint64_t page=8192;auto byteOffset=uint64_t(p.pointIndex)/8,keyOffset=byteOffset/page*page;
    std::string key=utf8(file)+":"+std::to_string(keyOffset);auto found=maskPages.find(key);
    if(found==maskPages.end()){
      if(maskPages.size()>=64)maskPages.clear();auto& bytes=maskPages[key];bytes=read_range(file,keyOffset,std::min(page,(p.nodeCount+7)/8-keyOffset));found=maskPages.find(key);
    }return bool(found->second.at(size_t(byteOffset-keyOffset))&(1<<(p.pointIndex&7)));
  }
  std::string name=c.at("field"),type=c.at("type");int element=c.value("element",0);
  if(name=="classification")return type=="uint8"?J(p.category):J();
  if(name=="coordinate.X"||name=="coordinate.Y"||name=="coordinate.Z"){int k=name.back()=='X'?0:name.back()=='Y'?1:2;return type=="double"?J(p.xyz[k]+offset[k]):J();}
  if(name=="local.X"||name=="local.Y"||name=="local.Z"){int k=name.back()=='X'?0:name.back()=='Y'?1:2;return p.xyz[k];}
  auto a=attr(name);if(!a||a->type!=type||element<0||element>=a->elements)return J();
  if(type=="uint64"&&a->size==a->elements*8)return J(le<uint64_t>(p.bytes+a->offset+element*8));
  if(type=="int64"&&a->size==a->elements*8)return J(le<int64_t>(p.bytes+a->offset+element*8));
  double value=scalar(p,*a,element);return std::isfinite(value)?J(value):J();
}
PointQuery::PointQuery(const J& query):scope(query.is_null()?J():query.value("scope",J())) {
  if(query.is_null())return;
  invert=query.value("invert",false);
  for(auto& c:query.value("hiddenClasses",J::array()))hidden.at(c.get<size_t>())=true;
  if(query.contains("selection")&&!query.at("selection").is_null())selection=std::make_unique<Selection>(query.at("selection"));
  if(query.contains("rangeSelection")&&!query.at("rangeSelection").is_null())range=std::make_unique<Selection>(query.at("rangeSelection"));
}
bool PointQuery::hit(const Cloud& cloud,const Point& pt)const {
  if(pt.deleted||hidden.at(pt.category)||!scope.hit(pt.local[0],pt.local[1],pt.local[2]))return false;
  Selection::Reader read=[&](const J& c){return cloud.query_value(pt,c);};
  if(range&&!range->hit(pt.local[0],pt.local[1],pt.local[2],read))return false;
  if(!selection)return true;
  if(invert&&!selection->within(pt.local[0],pt.local[1],pt.local[2]))return false;
  int value=selection->test(pt.local[0],pt.local[1],pt.local[2],read);
  return value<0?false:invert?value==0:value==1;
}
namespace {
// Conservative tests only. Keep command order and always replay unknown,
// inverted and attribute-dependent selections through the original evaluator.
struct EditBounds {
  V3 lo,hi;
  bool overlaps(const Region& r)const {
    if(!r.enabled)return true;
    double a=std::abs(r.c),b=std::abs(r.s);
    V3 extent{a*r.half[0]+b*r.half[1],b*r.half[0]+a*r.half[1],r.half[2]};
    for(int i=0;i<3;++i){
      double pad=1e-6+1e-12*(std::abs(r.center[i])+extent[i]);
      if(lo[i]>r.center[i]+extent[i]+pad||hi[i]<r.center[i]-extent[i]-pad)return false;
    }
    return true;
  }
  bool possible(const Operation& op)const {
    if(op.type=="classifyPoints")return true;
    if(!op.legacy && !overlaps(op.scope) && op.selection)return false;
    if(op.invert||!op.selection)return true;
    auto& s=*op.selection;
    if(s.kind=="region")return overlaps(s.region);
    if(s.kind!="brush"||s.samples.empty())return true;
    // With strictly positive homogeneous w the projected extrema occur at
    // corners. Near the eye plane fall back to full evaluation.
    double left=inf,right=-inf,top=inf,bottom=-inf;
    auto& m=s.m;
    for(int c=0;c<8;++c){
      double x=c&1?hi[0]:lo[0],y=c&2?hi[1]:lo[1],z=c&4?hi[2]:lo[2];
      double w=m[3]*x+m[7]*y+m[11]*z+m[15];
      if(!(w>1e-8))return true;
      double u=(1+(m[0]*x+m[4]*y+m[8]*z+m[12])/w)*s.vw/2;
      double v=(1-(m[1]*x+m[5]*y+m[9]*z+m[13])/w)*s.vh/2;
      if(!std::isfinite(u)||!std::isfinite(v))return true;
      left=std::min(left,u);right=std::max(right,u);top=std::min(top,v);bottom=std::max(bottom,v);
    }
    return !(left>s.brushRight||right<s.brushLeft||top>s.brushBottom||bottom<s.brushTop);
  }
};
}
void Cloud::scan(const std::function<void(Point&)>& visit,const J& req,const Region& scope) {
  struct Box{V3 min,max;std::string key="r";};struct Chunk{uint64_t at,size;Box box;};
  std::ifstream hierarchy(folder/"hierarchy.bin",std::ios::binary),octree(folder/"octree.bin",std::ios::binary);
  if(!hierarchy||!octree)throw std::runtime_error("Cannot open Potree data files");
  auto hs=fs::file_size(folder/"hierarchy.bin"),os=fs::file_size(folder/"octree.bin");
  auto read=[](std::ifstream& f,uint64_t at,size_t size){std::vector<uint8_t>b(size);f.seekg(std::streamoff(at));if(!f.read(reinterpret_cast<char*>(b.data()),std::streamsize(size)))throw std::runtime_error("Truncated point cloud block");return b;};
  Box root;for(int k=0;k<3;k++){root.min[k]=meta.at("boundingBox").at("min").at(k).get<double>()-offset[k];root.max[k]=meta.at("boundingBox").at("max").at(k).get<double>()-offset[k];}
  std::vector<Chunk> pending{{0,meta.at("hierarchy").at("firstChunkSize"),root}};std::set<std::pair<uint64_t,uint64_t>>seen;count=nodes=0;uint64_t accounted=0;
  V3 clipMin{},clipMax{};if(scope.enabled){V3 half{std::abs(scope.c)*scope.half[0]+std::abs(scope.s)*scope.half[1],std::abs(scope.s)*scope.half[0]+std::abs(scope.c)*scope.half[1],scope.half[2]};for(int k=0;k<3;k++){clipMin[k]=scope.center[k]-half[k];clipMax[k]=scope.center[k]+half[k];}}
  while(!pending.empty()) {check_cancel(req);auto chunk=pending.back();pending.pop_back();if(!seen.insert({chunk.at,chunk.size}).second||chunk.size%22||chunk.size>64*1024*1024||chunk.at>hs||chunk.size>hs-chunk.at)throw std::runtime_error("Invalid Potree hierarchy");auto h=read(hierarchy,chunk.at,size_t(chunk.size));std::vector<Box> boxes{chunk.box};
    for(size_t i=0;i<h.size()/22;i++){if(i>=boxes.size())throw std::runtime_error("Invalid hierarchy child count");auto p=h.data()+i*22;int type=p[0];uint64_t n=le<uint32_t>(p+2),at=le<uint64_t>(p+6),bytes=le<uint64_t>(p+14);auto box=boxes[i];if(type==2){pending.push_back({at,bytes,box});continue;}if(type>1||at>os||bytes!=n*stride||bytes>os-at)throw std::runtime_error("Invalid Potree point block");
      for(int c=0;c<8;c++)if(p[1]&(1<<c)){auto child=box;child.key+=char('0'+c);for(int k=0;k<3;k++){double mid=(box.min[k]+box.max[k])/2;if(c&(1<<(2-k)))child.min[k]=mid;else child.max[k]=mid;}boxes.push_back(child);}
      bool intersects=true;if(scope.enabled)for(int k=0;k<3;k++)if(box.min[k]>clipMax[k]||box.max[k]<clipMin[k])intersects=false;
      if(!intersects){accounted+=n;nodes++;progress("scan",count,meta.at("points"));continue;}
      size_t batch=std::max(1,4*1024*1024/stride);
      for(uint64_t first=0;first<n;first+=batch){check_cancel(req);size_t length=size_t(std::min<uint64_t>(batch,n-first));auto data=read(octree,at+first*stride,length*stride);
        std::vector<Operation*> candidates;
        if(ops.size()>=16){
          // Use actual float coordinates, even when hierarchy bounds or
          // source quantization disagree with the nominal octree extents.
          EditBounds bounds{{inf,inf,inf},{-inf,-inf,-inf}};
          for(size_t j=0;j<length;++j)for(int k=0;k<3;++k){
            double v=float(le<int32_t>(data.data()+j*stride+pos+k*4)*scale[k]);
            bounds.lo[k]=std::min(bounds.lo[k],v);bounds.hi[k]=std::max(bounds.hi[k],v);
          }
          for(auto& op:ops)if(bounds.possible(op))candidates.push_back(&op);
        }else for(auto& op:ops)candidates.push_back(&op);
        for(size_t j=0;j<length;j++){Point pt;pt.nodeKey=box.key;pt.pointIndex=first+j;pt.nodeCount=n;pt.bytes=data.data()+j*stride;for(int k=0;k<3;k++){pt.xyz[k]=le<int32_t>(pt.bytes+pos+k*4)*scale[k];pt.local[k]=double(float(pt.xyz[k]));}if(!scope.hit(pt.local[0],pt.local[1],pt.local[2]))continue;pt.category=classification<0?0:pt.bytes[classification];
           auto x=pt.local[0],y=pt.local[1],z=pt.local[2];Selection::Reader reader=[&](const J& condition){return query_value(pt,condition);};
            for(auto* candidate:candidates){auto& op=*candidate;if(pt.deleted)break;if(op.type=="classifyPoints"){auto label=op.point_label(pt.nodeKey,pt.pointIndex,pt.nodeCount);if(label==1)pt.category=op.category;else if(label==2&&op.nonGroundCategory>=0)pt.category=op.nonGroundCategory;continue;}if(op.type=="classify"||op.type=="delete"){if(op.hit(x,y,z,pt.category,reader)){if(op.type=="delete")pt.deleted=true;else pt.category=op.category;}continue;}throw std::runtime_error("Unsupported point operation");
          }visit(pt);
        }count+=length;accounted+=length;progress("scan",count,meta.at("points"));
      }nodes++;
    }
  }if(accounted!=meta.at("points").get<uint64_t>())throw std::runtime_error("Hierarchy point count differs from metadata");
}
}
#ifndef SCENELOOM_POINTCLOUD_LIBRARY
int main(int argc,char** argv){try {if(argc!=3||std::string(argv[1])!="--request")throw std::runtime_error("Expected --request <file>");auto req=read_json(path(argv[2]));if(req.at("protocolVersion")!=1)throw std::runtime_error("Unsupported task protocol");Cloud cloud(req.at("input"));std::string id=req.at("algorithm");J result;if(id=="pointcloud.export")result=run_export(cloud,req);else if(id=="pointcloud.csf")result=run_csf(cloud,req);else if(id=="pointcloud.denoise")result=run_denoise(cloud,req);else if(id=="pointcloud.statistics")result=run_statistics(cloud,req);else throw std::runtime_error("Unsupported point cloud algorithm");check_cancel(req);result["protocolVersion"]=1;result["algorithm"]=id;write_json(path(req.at("resultFile")),result);return 0;}catch(const std::exception&e){event({{"type","error"},{"message",e.what()}});return 1;}}
#endif
