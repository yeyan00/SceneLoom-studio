#include "common.hpp"
#include "thinning.hpp"
#include <laszip_api.h>
namespace sl {
namespace {
struct Writer {
  laszip_POINTER handle=nullptr;bool opened=false;
  Writer(){if(laszip_create(&handle))throw std::runtime_error("Cannot create LASzip writer");}
  void check(int result){if(!result)return;laszip_CHAR*error=nullptr;laszip_get_error(handle,&error);throw std::runtime_error(error?error:"LASzip operation failed");}
  ~Writer(){if(opened)laszip_close_writer(handle);if(handle)laszip_destroy(handle);}
};
int extra_type(const std::string&t){if(t=="float32")return 8;if(t=="float64")return 9;static const std::vector<std::string>types{"uint8","int8","uint16","int16","uint32","int32","uint64","int64","float","double"};auto i=std::find(types.begin(),types.end(),t);if(i==types.end())throw std::runtime_error("Unsupported exported attribute type: "+t);return int(i-types.begin());}
}
J run_export(Cloud&cloud,const J&req){if(req.at("parameters").contains("batch"))return run_batch_export(cloud,req);auto output=path(req.at("output").at("file"));if(fs::exists(output))throw std::runtime_error("Output already exists");auto format=req.at("parameters").value("format","las");if(format=="csv")return run_csv_export(cloud,req,output);if(format!="las"&&format!="laz")throw std::runtime_error("Expected LAS or LAZ export");PointQuery query(req.at("input").value("query",J()));Writer w;laszip_header_struct*h=nullptr;w.check(laszip_get_header_pointer(w.handle,&h));
  h->version_major=1;h->version_minor=4;h->header_size=375;h->offset_to_point_data=375;h->point_data_format=7;h->point_data_record_length=36;h->number_of_point_records=0;h->extended_number_of_point_records=0;std::strncpy(h->system_identifier,"SceneLoom Studio",31);std::strncpy(h->generating_software,"SceneLoom C++ Engine",31);
  h->x_scale_factor=cloud.scale[0];h->y_scale_factor=cloud.scale[1];h->z_scale_factor=cloud.scale[2];h->x_offset=cloud.offset[0];h->y_offset=cloud.offset[1];h->z_offset=cloud.offset[2];
  struct Extra{const Attribute*a;int offset,size,element;std::string name;};std::vector<Extra>extras;int extraBytes=0;J mapping=J::array();std::set<std::string>names;
  const std::set<std::string>standard{"position","classification","rgb","rgba","intensity","gps-time","gpsTime","return number","returnNumber","number of returns","numberOfReturns","scan angle rank","scanAngleRank","scan angle","user data","userData","point source id","pointSourceID","classification flags","scan direction flag","edge of flight line","scanner channel"};
  for(auto&a:cloud.attrs)if(!standard.contains(a.name)){int type=extra_type(a.type);if(a.elements<1||a.elements>64||a.size%a.elements)throw std::runtime_error("Unsupported extra attribute shape");for(int e=0;e<a.elements;e++){std::string name=a.name+(a.elements>1?"_"+std::to_string(e):"");if(name.size()>31)name=name.substr(0,24)+"_"+std::to_string(extras.size());if(!names.insert(name).second)throw std::runtime_error("Duplicate output attribute name");w.check(laszip_add_attribute(w.handle,type,name.c_str(),"Potree source attribute",1,0));int size=a.size/a.elements;extras.push_back({&a,extraBytes,size,e,name});extraBytes+=size;mapping.push_back({{"name",name},{"source",a.name},{"element",e},{"type",a.type}});}}
  // LASzip adds Extra Bytes descriptors, but callers supply the point record length.
  if(extraBytes>65535-36)throw std::runtime_error("Output point record too large");h->point_data_record_length=laszip_U16(36+extraBytes);
  w.check(laszip_request_native_extension(w.handle,1));w.check(laszip_open_writer(w.handle,utf8(output).c_str(),format=="laz"));w.opened=true;laszip_point_struct*p=nullptr;w.check(laszip_get_point_pointer(w.handle,&p));uint64_t written=0,deleted=0;std::array<uint64_t,256>classes{};
  // Attribute layout is constant throughout the scan. Resolve aliases once.
  auto field=[&](std::initializer_list<const char*> names)->const Attribute*{
    for(auto name:names)if(auto a=cloud.attr(name))return a;
    return nullptr;
  };
  auto number=[&](Point& pt,const Attribute* a,double fallback){return a?cloud.scalar(pt,*a):fallback;};
  const auto rgb=field({"rgb","rgba"});
  const auto intensity=field({"intensity"});
  const auto returnField=field({"return number","returnNumber"});
  const auto returnsField=field({"number of returns","numberOfReturns"});
  const auto gps=field({"gps-time","gpsTime"});
  const auto user=field({"user data","userData"});
  const auto sourceId=field({"point source id","pointSourceID"});
  const auto rank=field({"scan angle rank","scanAngleRank"});
  const auto scanAngle=field({"scan angle"});
  const auto classFlags=field({"classification flags"});
  const auto direction=field({"scan direction flag"});
  const auto edge=field({"edge of flight line"});
  const auto channel=field({"scanner channel"});
   J thinning;try{thinning=scan_export_points(cloud,req,query,[&](Point&pt){p->X=le<int32_t>(pt.bytes+cloud.pos);p->Y=le<int32_t>(pt.bytes+cloud.pos+4);p->Z=le<int32_t>(pt.bytes+cloud.pos+8);p->intensity=laszip_U16(std::clamp(number(pt,intensity,0),0.,65535.));p->extended_point_type=1;p->extended_classification=laszip_U8(pt.category);p->classification=pt.category<=31?laszip_U8(pt.category):0;
    auto returnNumber=int(number(pt,returnField,1)),numberOfReturns=int(number(pt,returnsField,1));if(returnNumber<0||returnNumber>15||numberOfReturns<0||numberOfReturns>15)throw std::runtime_error("Return fields exceed LAS 1.4 range");p->extended_return_number=laszip_U8(returnNumber);p->extended_number_of_returns=laszip_U8(numberOfReturns);p->return_number=returnNumber<=7?laszip_U8(returnNumber):0;p->number_of_returns=numberOfReturns<=7?laszip_U8(numberOfReturns):0;
    p->gps_time=number(pt,gps,0);p->user_data=laszip_U8(number(pt,user,0));p->point_source_ID=laszip_U16(number(pt,sourceId,0));double angle=number(pt,rank,0);p->extended_scan_angle=laszip_I16(std::clamp(std::round(angle/.006),-30000.,30000.));
    if(scanAngle)p->extended_scan_angle=laszip_I16(number(pt,scanAngle,0));
    auto flags=int(number(pt,classFlags,0));if(flags<0||flags>15)throw std::runtime_error("Invalid classification flags");p->extended_classification_flags=laszip_U8(flags);p->synthetic_flag=flags&1;p->keypoint_flag=(flags>>1)&1;p->withheld_flag=(flags>>2)&1;
    p->scan_direction_flag=number(pt,direction,0)!=0;p->edge_of_flight_line=number(pt,edge,0)!=0;p->extended_scanner_channel=laszip_U8(number(pt,channel,0));
    if(rgb)for(int k=0;k<3;k++)p->rgb[k]=laszip_U16(cloud.scalar(pt,*rgb,k)*(rgb->type=="uint8"?257:1));else for(int k=0;k<3;k++)p->rgb[k]=0;
    if(p->num_extra_bytes!=extraBytes)throw std::runtime_error("LASzip extra byte layout mismatch");for(auto&e:extras){auto dest=p->extra_bytes+e.offset;std::memcpy(dest,pt.bytes+e.a->offset+e.element*e.size,e.size);}
    w.check(laszip_write_point(w.handle));w.check(laszip_update_inventory(w.handle));written++;classes.at(pt.category)++;
  });deleted=thinning.at("deletedPoints");w.check(laszip_close_writer(w.handle));w.opened=false;}catch(...){if(w.opened){laszip_close_writer(w.handle);w.opened=false;}std::error_code ec;fs::remove(output,ec);throw;}
  J counts=J::object();for(int i=0;i<256;i++)if(classes[i])counts[std::to_string(i)]=classes[i];
  return {{"file",utf8(output)},{"format",format},{"points",written},{"thinning",thinning},{"deletedPoints",deleted},{"scannedPoints",cloud.count},{"nodes",cloud.nodes},{"classes",counts},{"extraAttributes",mapping},{"peakRssBytes",peak_memory()},{"warnings",J::array({"Export reconstructs LAS from available Potree attributes; original LAS VLRs, waveform and CRS metadata are not restored."})},{"backend","cpp"}};
}
}
