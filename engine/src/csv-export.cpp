#include "common.hpp"
#include "thinning.hpp"
#include <iomanip>

namespace sl {
namespace {
std::string quoted(const std::string& value) {
  std::string result="\"";
  for(char c:value){if(c=='\"')result+='\"';result+=c;}
  return result+'\"';
}
struct CsvField {const Attribute* attribute;int element;std::string name;};
}
J run_csv_export(Cloud& cloud,const J& req,const fs::path& output) {
  PointQuery query(req.at("input").value("query",J()));
  auto section=req.at("parameters").value("section",J());
  std::vector<CsvField> fields;
  std::set<std::string> names{"X","Y","Z","classification"};
  if(!section.is_null()){names.insert("s");names.insert("t");}
  J mapping=J::array();
  for(auto& a:cloud.attrs) {
    if(a.name=="position"||a.name=="classification")continue;
    if(a.elements<1||a.elements>64||a.size%a.elements)throw std::runtime_error("Unsupported CSV attribute shape");
    for(int e=0;e<a.elements;e++) {
      std::string base=a.name+(a.elements>1?"_"+std::to_string(e):""),name=base;
      for(int suffix=1;!names.insert(name).second;suffix++)name=base+"_"+std::to_string(suffix);
      fields.push_back({&a,e,name});
      mapping.push_back({{"name",name},{"source",a.name},{"element",e},{"type",a.type}});
    }
  }
  std::ofstream f(output,std::ios::binary);
  if(!f)throw std::runtime_error("Cannot open CSV output");
  uint64_t written=0;std::array<uint64_t,256> classes{};J thinning;
  try {
    f<<"\xEF\xBB\xBF"<<"X,Y,Z,classification";
    for(auto& field:fields)f<<','<<quoted(field.name);
    if(!section.is_null())f<<",s,t";
    f<<"\r\n"<<std::setprecision(17);
    std::array<double,16> m{};std::array<double,2> a{},b{};
    double length=0,aspect=1,scale=1,displacement=0;
    if(!section.is_null()) {
      m=section.at("matrix").get<decltype(m)>();a=section.at("a").get<decltype(a)>();b=section.at("b").get<decltype(b)>();
      length=std::hypot(b[0]-a[0],b[1]-a[1]);aspect=section.at("aspect");scale=section.at("scale");displacement=section.at("displacement");
    }
    thinning=scan_export_points(cloud,req,query,[&](Point& pt) {
      for(int k=0;k<3;k++)f<<(k?",":"")<<pt.xyz[k]+cloud.offset[k];
      f<<','<<pt.category;
      for(auto& field:fields) {
        f<<',';const auto& attr=*field.attribute;
        const auto* bytes=pt.bytes+attr.offset+field.element*(attr.size/attr.elements);
        if(attr.type=="uint64"&&attr.size==attr.elements*8)f<<le<uint64_t>(bytes);
        else if(attr.type=="int64"&&attr.size==attr.elements*8)f<<le<int64_t>(bytes);
        else {double value=cloud.scalar(pt,attr,field.element);if(std::isfinite(value))f<<value;}
      }
      if(!section.is_null()) {
        double x=pt.xyz[0],y=pt.xyz[1],z=pt.xyz[2],w=m[3]*x+m[7]*y+m[11]*z+m[15];
        if(w>0) {
          double qx=(m[0]*x+m[4]*y+m[8]*z+m[12])/w*aspect-a[0],qy=(m[1]*x+m[5]*y+m[9]*z+m[13])/w-a[1];
          double ux=(b[0]-a[0])/length,uy=(b[1]-a[1])/length;
          f<<','<<(qx*ux+qy*uy)*scale<<','<<(-qx*uy+qy*ux-displacement)*scale;
        }else f<<",,";
      }
      f<<"\r\n";if(!f)throw std::runtime_error("Cannot write CSV; check free disk space");
      written++;classes.at(pt.category)++;
    });
    f.close();if(!f)throw std::runtime_error("Cannot finish CSV output");
  }catch(...) {f.close();std::error_code ec;fs::remove(output,ec);throw;}
  J counts=J::object();for(int i=0;i<256;i++)if(classes[i])counts[std::to_string(i)]=classes[i];
  return {{"file",utf8(output)},{"format","csv"},{"points",written},{"scannedPoints",cloud.count},{"nodes",cloud.nodes},
    {"classes",counts},{"thinning",thinning},{"extraAttributes",mapping},{"peakRssBytes",peak_memory()},{"backend","cpp"},
    {"warnings",section.is_null()?J::array():J::array({"s and t are frozen screen-plane coordinates scaled at the drawing reference depth, not perspective-correct world distances."})}};
}
}
