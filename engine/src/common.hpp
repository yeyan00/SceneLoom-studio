#pragma once
#include <nlohmann/json.hpp>
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <limits>
#include <map>
#include <memory>
#include <numeric>
#include <queue>
#include <set>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>
#ifdef _WIN32
#include <windows.h>
#include <psapi.h>
#undef near
#undef far
#else
#include <sys/resource.h>
#endif
namespace sl {
using J = nlohmann::json;
namespace fs = std::filesystem;
using V3 = std::array<double,3>;
inline const double inf = std::numeric_limits<double>::infinity();
inline const double nan = std::numeric_limits<double>::quiet_NaN();
inline uint64_t peak_memory() {
#ifdef _WIN32
  PROCESS_MEMORY_COUNTERS info{};if(GetProcessMemoryInfo(GetCurrentProcess(),&info,sizeof(info)))return info.PeakWorkingSetSize;return 0;
#else
  rusage info{};if(getrusage(RUSAGE_SELF,&info))return 0;
#ifdef __APPLE__
  return info.ru_maxrss;
#else
  return uint64_t(info.ru_maxrss)*1024;
#endif
#endif
}
inline fs::path path(const std::string& s) { return fs::path(std::u8string(s.begin(),s.end())); }
inline std::string utf8(const fs::path& p) { auto s=p.u8string(); return {s.begin(),s.end()}; }
inline J read_json(const fs::path& p) { std::ifstream f(p); if(!f) throw std::runtime_error("Cannot open JSON: "+utf8(p)); J j; f>>j; return j; }
inline void write_json(const fs::path& p,const J& j) { std::ofstream f(p,std::ios::binary); if(!f) throw std::runtime_error("Cannot write JSON: "+utf8(p)); f<<j.dump(); f.close(); if(!f) throw std::runtime_error("Cannot finish JSON: "+utf8(p)); }
inline std::vector<uint8_t> read_range(const fs::path& file,uint64_t offset,uint64_t size){std::ifstream f(file,std::ios::binary);if(!f)throw std::runtime_error("Cannot open binary page");f.seekg(std::streamoff(offset));std::vector<uint8_t> bytes(size_t(size),uint8_t(0));if(size&&!f.read(reinterpret_cast<char*>(bytes.data()),std::streamsize(size)))throw std::runtime_error("Truncated binary page");return bytes;}
inline void event(const J& j) { std::cout<<j.dump()<<std::endl; }
inline void progress(const std::string& phase,uint64_t done,uint64_t total) { event({{"type","progress"},{"phase",phase},{"done",done},{"total",total}}); }
inline void check_cancel(const J& req) {  if(req.contains("cancelFile") && fs::exists(path(req.at("cancelFile")))) throw std::runtime_error("Task cancelled"); }
template<class T> T le(const uint8_t* p) { T v; std::memcpy(&v,p,sizeof(T)); return v; }
inline bool contains(const J& a,int v) { if(!a.is_array()) return false; for(auto& x:a) if(x==v) return true; return false; }
struct Region { bool enabled=false; V3 center{},half{}; double c=1,s=0; explicit Region(const J& j=J()) { if(j.is_null())return; enabled=true; center=j.at("center").get<V3>();half=j.at("half").get<V3>(); double a=j.at("angle"); c=cos(a);s=sin(a); } bool hit(double x,double y,double z)const { if(!enabled)return true; x-=center[0];y-=center[1];return std::abs(x*c+y*s)<=half[0]+1e-7&&std::abs(-x*s+y*c)<=half[1]+1e-7&&std::abs(z-center[2])<=half[2]+1e-7; } };
struct Selection {
  using Reader=std::function<J(const J&)>;
  J predicate;
  J section,sectionPolygon;Region region;
  std::array<double,2> sectionStart{},sectionUnit{};
  double sectionLength=0,sectionWidth=0,sectionAspect=1,sectionScale=1,sectionDisplacement=0;
  std::string kind; std::array<double,16> m{}; std::vector<std::array<double,2>> polygon;
  double brushLeft=inf,brushRight=-inf,brushTop=inf,brushBottom=-inf;
  std::vector<std::array<double,3>> samples; double near=-1,far=1,vw=0,vh=0; bool depth=false;
  std::unique_ptr<Selection> a,b,sectionBrush;
  explicit Selection(const J& j);
  bool hit(double x,double y,double z,const Reader& read={})const;
  int test(double x,double y,double z,const Reader& read={})const;
  bool within(double x,double y,double z)const;
};
struct Operation {
    std::string type; int category=0,nonGroundCategory=-1; bool invert=false,legacy=false;
  std::array<bool,256> hidden{}; Region scope; std::unique_ptr<Selection> selection,rangeSelection;
  fs::path pointAsset;J pointNodes;std::string labelNode;std::vector<uint32_t> pointLabels;
  explicit Operation(const J& j);
  uint32_t point_label(const std::string& node,uint64_t index,uint64_t count);
  bool hit(double x,double y,double z,int cat,const Selection::Reader& read={})const;
};
struct Point { V3 xyz{},local{}; int category=0; bool deleted=false; const uint8_t* bytes=nullptr;
  std::string nodeKey; uint64_t pointIndex=0,nodeCount=0;
};
struct Attribute { std::string name,type; int offset=0,size=0,elements=1; J info; };
struct Cloud {
  fs::path folder; J meta; std::vector<Attribute> attrs; int stride=0,pos=-1,classification=-1;
  V3 scale{},offset{}; uint64_t count=0,nodes=0; std::vector<Operation> ops;
  mutable std::map<std::string,std::vector<uint8_t>> maskPages;
  mutable std::map<std::string,uint64_t> maskSizes;
  explicit Cloud(const J& input);
  const Attribute* attr(const std::string& name) const;
  double scalar(const Point& p,const Attribute& a,int element=0) const;
  J query_value(const Point& p,const J& condition) const;
  void scan(const std::function<void(Point&)>& visit,const J& req,const Region& scope=Region());
};
// Compile a frozen query once per scan; source predicates use the effective state.
struct PointQuery {
  Region scope;
  std::unique_ptr<Selection> selection,range;
  std::array<bool,256> hidden{};
  bool invert=false;
  explicit PointQuery(const J& query=J());
  bool hit(const Cloud&,const Point&)const;
};
J run_export(Cloud&,const J&);
J run_batch_export(Cloud&,const J&);
J run_csv_export(Cloud&,const J&,const fs::path&);
J run_csf(Cloud&,const J&);
J run_denoise(Cloud&,const J&);
J run_statistics(Cloud&,const J&);
}
