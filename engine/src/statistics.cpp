#include "common.hpp"

namespace sl {
namespace {
struct Cleanup {fs::path file;~Cleanup(){std::error_code ec;fs::remove_all(file,ec);}};
}
J run_statistics(Cloud& cloud,const J& req){
  auto parameters=req.at("parameters"),field=parameters.at("field");std::string name=field.at("id"),type=field.at("type");int bins=parameters.at("bins");if(bins<2||bins>256)throw std::runtime_error("Invalid statistics bins");
  bool wide=type.rfind("uint",0)==0||type.rfind("int",0)==0,signedWide=type.rfind("int",0)==0,stringInteger=type=="int64"||type=="uint64";J condition={{"field",name},{"type",type},{"element",field.value("element",0)}};
  auto directory=path(req.at("output").at("directory"));fs::create_directories(directory);auto work=directory/".statistics";if(!fs::create_directory(work))throw std::runtime_error("Statistics workspace already exists");Cleanup cleanup{work};
  std::ofstream scores(work/"values.bin",std::ios::binary);if(!scores)throw std::runtime_error("Cannot write statistics spool");
  PointQuery query(req.at("input").value("query",J()));uint64_t valid=0,deleted=0,missing=0,n=0,loKey=0,hiKey=0,anchorKey=0;double low=0,high=0,anchor=0;long double mean=0,m2=0;std::array<uint64_t,256> classes{};
  auto key=[&](const J& value){return signedWide?(uint64_t(value.get<int64_t>())^(uint64_t(1)<<63)):value.get<uint64_t>();};
  auto exact=[&](uint64_t k)->J{if(signedWide){uint64_t bits=k^(uint64_t(1)<<63);int64_t v;std::memcpy(&v,&bits,8);return stringInteger?J(std::to_string(v)):J(v);}return stringInteger?J(std::to_string(k)):J(k);};
  cloud.scan([&](Point& pt){Point state=pt;state.deleted=false;if(!query.hit(cloud,state))return;if(pt.deleted){deleted++;return;}valid++;classes.at(pt.category)++;
    J value=cloud.query_value(pt,condition);if(value.is_null()){missing++;return;}
    uint64_t k=0;double v=0;long double delta=0;
    if(wide){k=key(value);if(!n)loKey=hiKey=anchorKey=k;loKey=std::min(loKey,k);hiKey=std::max(hiKey,k);delta=k>=anchorKey?static_cast<long double>(k-anchorKey):-static_cast<long double>(anchorKey-k);scores.write(reinterpret_cast<const char*>(&k),8);}
    else{v=value.get<double>();if(!std::isfinite(v)){missing++;return;}if(!n)low=high=anchor=v;low=std::min(low,v);high=std::max(high,v);delta=static_cast<long double>(v)-anchor;scores.write(reinterpret_cast<const char*>(&v),8);}
    if(!scores)throw std::runtime_error("Cannot write statistics values; check free disk space");n++;long double d=delta-mean;mean+=d/n;m2+=d*(delta-mean);
  },req);scores.close();if(!scores)throw std::runtime_error("Cannot finish statistics spool");
  J histogram=J::array();std::vector<uint64_t> frequencies(bins,0);uint64_t width=wide?(hiKey-loKey)/uint64_t(bins)+1:0;
  std::vector<double> edges;if(!wide&&n)for(int i=0;i<=bins;i++)edges.push_back(std::lerp(low,high,double(i)/bins));
  if(n){std::ifstream f(work/"values.bin",std::ios::binary);if(!f)throw std::runtime_error("Cannot read statistics spool");for(uint64_t i=0;i<n;i++){if((i&4095)==0){check_cancel(req);progress("histogram",i,n);}int bin=0;
      if(wide){uint64_t k;if(!f.read(reinterpret_cast<char*>(&k),8))throw std::runtime_error("Truncated statistics values");bin=int(std::min<uint64_t>((k-loKey)/width,uint64_t(bins-1)));}
      else{double v;if(!f.read(reinterpret_cast<char*>(&v),8))throw std::runtime_error("Truncated statistics values");bin=low==high?0:int(std::upper_bound(edges.begin()+1,edges.end()-1,v)-edges.begin()-1);}
      frequencies.at(bin)++;
    }
    for(int i=0;i<bins;i++){
      if(wide){uint64_t distance=hiKey-loKey;if(uint64_t(i)>distance/width)break;uint64_t lower=loKey+uint64_t(i)*width;bool last=distance-uint64_t(i)*width<width;histogram.push_back({{"count",frequencies[i]},{"lower",exact(lower)},{"upper",exact(last?hiKey:lower+width)},{"upperInclusive",last}});}
      else{if(low==high&&i>0)break;histogram.push_back({{"count",frequencies[i]},{"lower",edges[i]},{"upper",low==high?high:edges[i+1]},{"upperInclusive",low==high||i==bins-1}});}
    }
  }
  J counts=J::object();for(int i=0;i<256;i++)if(classes[i])counts[std::to_string(i)]=classes[i];
  long double base=wide?static_cast<long double>(anchorKey):anchor;
  if(signedWide){uint64_t bits=anchorKey^(uint64_t(1)<<63);int64_t v;std::memcpy(&v,&bits,8);base=static_cast<long double>(v);}
  auto finite=[](long double value)->J{double v=double(value);return std::isfinite(v)?J(v):J();};
  return {{"validPoints",valid},{"deletedPoints",deleted},{"classes",counts},{"scannedPoints",cloud.count},{"nodes",cloud.nodes},{"sourceScans",1},
    {"field",field},{"numeric",{{"count",n},{"missing",missing},{"min",n?(wide?exact(loKey):J(low)):J()},{"max",n?(wide?exact(hiKey):J(high)):J()},{"mean",n?finite(base+mean):J()},{"stddev",n?finite(std::sqrt(std::max(static_cast<long double>(0),m2/n))):J()},{"variance","population"},{"moments","floating-point"}}},{"histogram",histogram},{"peakRssBytes",peak_memory()},{"backend","cpp"}};
}
}
