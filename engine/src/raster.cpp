#include "common.hpp"
#include <tiffio.h>

namespace sl {
namespace {
constexpr uint32_t side=256;
struct Cleanup {fs::path directory;~Cleanup(){std::error_code ec;fs::remove_all(directory,ec);}};
struct Record {uint64_t tile=0;uint32_t cell=0;double value=nan;};
void put(std::ostream& f,const Record& r){f.write(reinterpret_cast<const char*>(&r.tile),8);f.write(reinterpret_cast<const char*>(&r.cell),4);f.write(reinterpret_cast<const char*>(&r.value),8);if(!f)throw std::runtime_error("Cannot write raster spool; check disk space");}
bool get(std::istream& f,Record& r){if(!f.read(reinterpret_cast<char*>(&r.tile),8)){if(f.eof()&&f.gcount()==0)return false;throw std::runtime_error("Truncated raster spool");}if(!f.read(reinterpret_cast<char*>(&r.cell),4)||!f.read(reinterpret_cast<char*>(&r.value),8))throw std::runtime_error("Truncated raster spool");return true;}
struct SortedPoints {
  fs::path directory;size_t capacity;std::vector<Record> buffer;std::vector<fs::path> runs;uint64_t serial=0;
  SortedPoints(fs::path d,size_t n):directory(d),capacity(n){buffer.reserve(n);}
  fs::path next(){return directory/(std::to_string(serial++)+".bin");}
  J request;
  void flush(){if(buffer.empty())return;if(runs.size()>=4096)throw std::runtime_error("Raster run catalog budget exceeded");uint64_t visited=0;std::sort(buffer.begin(),buffer.end(),[&](auto& a,auto& b){if((++visited&1048575)==0)check_cancel(request);return a.tile<b.tile;});auto file=next();std::ofstream out(file,std::ios::binary);visited=0;for(auto& r:buffer){put(out,r);if((++visited&4095)==0)check_cancel(request);}out.close();if(!out)throw std::runtime_error("Cannot finish raster run");runs.push_back(file);buffer.clear();}
  void add(Record record){buffer.push_back(record);if(buffer.size()>=capacity)flush();}
  fs::path finish(const J& req){flush();std::vector<Record>().swap(buffer);
    while(runs.size()>1){std::vector<fs::path> merged;for(size_t first=0;first<runs.size();first+=32){check_cancel(req);size_t end=std::min(first+32,runs.size());auto file=next();std::ofstream out(file,std::ios::binary);
      struct Item {Record record;size_t stream;bool operator>(const Item& r)const{return record.tile>r.record.tile;}};std::priority_queue<Item,std::vector<Item>,std::greater<Item>> queue;
      std::vector<std::ifstream> streams;streams.reserve(end-first);for(size_t i=first;i<end;i++){streams.emplace_back(runs[i],std::ios::binary);if(!streams.back())throw std::runtime_error("Cannot open raster run");Record r;if(get(streams.back(),r))queue.push({r,i-first});}
      uint64_t visited=0;while(!queue.empty()){auto item=queue.top();queue.pop();put(out,item.record);Record r;if(get(streams[item.stream],r))queue.push({r,item.stream});if((++visited&4095)==0)check_cancel(req);}
      out.close();if(!out)throw std::runtime_error("Cannot finish sorted raster");streams.clear();for(size_t i=first;i<end;i++)fs::remove(runs[i]);merged.push_back(file);
    }runs=std::move(merged);}
    if(runs.empty())throw std::runtime_error("No valid points in raster extent");return runs.front();
  }
};
struct Cell {uint64_t points=0,n=0;double min=inf,max=-inf,mean=0,m2=0;void add(double v){points++;if(!std::isfinite(v))return;n++;min=std::min(min,v);max=std::max(max,v);if(n==1){mean=v;return;}double d=v-mean;mean=std::lerp(mean,v,1./n);m2+=d*(v-mean);}};
void tags(TIFF* t){static const TIFFFieldInfo fields[]={
  {33550,TIFF_VARIABLE,TIFF_VARIABLE,TIFF_DOUBLE,FIELD_CUSTOM,1,1,const_cast<char*>("ModelPixelScaleTag")},
  {33922,TIFF_VARIABLE,TIFF_VARIABLE,TIFF_DOUBLE,FIELD_CUSTOM,1,1,const_cast<char*>("ModelTiepointTag")},
  {34735,TIFF_VARIABLE,TIFF_VARIABLE,TIFF_SHORT,FIELD_CUSTOM,1,1,const_cast<char*>("GeoKeyDirectoryTag")},
  {42113,TIFF_VARIABLE,TIFF_VARIABLE,TIFF_ASCII,FIELD_CUSTOM,1,0,const_cast<char*>("GDAL_NODATA")}};TIFFMergeFieldInfo(t,fields,4);}
struct Image {
  TIFF* t=nullptr;std::string product;
  Image(const fs::path& file,const std::string& p,const J& grid,int epsg):product(p){
#ifdef _WIN32
    t=TIFFOpenW(file.c_str(),"w8");
#else
    t=TIFFOpen(file.c_str(),"w8");
#endif
    if(!t)throw std::runtime_error("Cannot create raster TIFF");tags(t);
    TIFFSetField(t,TIFFTAG_IMAGEWIDTH,grid.at("width").get<uint32_t>());TIFFSetField(t,TIFFTAG_IMAGELENGTH,grid.at("height").get<uint32_t>());
    TIFFSetField(t,TIFFTAG_SAMPLESPERPIXEL,1);TIFFSetField(t,TIFFTAG_BITSPERSAMPLE,64);TIFFSetField(t,TIFFTAG_SAMPLEFORMAT,SAMPLEFORMAT_IEEEFP);TIFFSetField(t,TIFFTAG_PLANARCONFIG,PLANARCONFIG_CONTIG);TIFFSetField(t,TIFFTAG_PHOTOMETRIC,PHOTOMETRIC_MINISBLACK);
    TIFFSetField(t,TIFFTAG_COMPRESSION,COMPRESSION_LZW);TIFFSetField(t,TIFFTAG_TILEWIDTH,side);TIFFSetField(t,TIFFTAG_TILELENGTH,side);TIFFSetField(t,42113,"nan");TIFFSetField(t,TIFFTAG_SOFTWARE,"SceneLoom Studio");
    double r=grid.at("resolution"),scale[3]={r,r,0},tie[6]={0,0,0,grid.at("origin").at(0),grid.at("origin").at(1),0};TIFFSetField(t,33550,3,scale);TIFFSetField(t,33922,6,tie);
    if(epsg){uint16_t keys[]={1,1,0,3,1024,0,1,1,1025,0,1,1,3072,0,1,uint16_t(epsg)};TIFFSetField(t,34735,16,keys);}else{uint16_t keys[]={1,1,0,1,1025,0,1,1};TIFFSetField(t,34735,8,keys);}
    TIFFSetField(t,TIFFTAG_IMAGEDESCRIPTION,("SceneLoom "+p+"; no interpolation; density in points/source-unit^2; raster area pixels").c_str());
  }
  ~Image(){if(t)TIFFClose(t);}
  void write(uint64_t tile,std::vector<double>& data){if(TIFFWriteEncodedTile(t,uint32_t(tile),data.data(),tmsize_t(data.size()*8))<0)throw std::runtime_error("Cannot write raster tile; check disk space");}
  void finish(){if(!TIFFWriteDirectory(t))throw std::runtime_error("Cannot finish raster TIFF");TIFFClose(t);t=nullptr;}
};
double value(const Cell& c,const std::string& p,double area){if(!c.points)return nan;double result=nan;if(p=="count")result=double(c.points);else if(p=="density")result=c.points/area;else if(c.n){if(p=="min")result=c.min;else if(p=="max")result=c.max;else if(p=="stddev")result=std::isfinite(c.m2)?std::sqrt(std::max(0.,c.m2/c.n)):nan;else result=c.mean;}return std::isfinite(result)?result:nan;}
}
J run_raster(Cloud& cloud,const J& req){
  auto p=req.at("parameters"),grid=p.at("grid"),field=p.at("field");double resolution=grid.at("resolution");uint32_t width=grid.at("width"),height=grid.at("height"),cols=(width+255)/256,rows=(height+255)/256;uint64_t tileCount=uint64_t(cols)*rows;
  if(!width||!height||tileCount>1000000||!std::isfinite(resolution)||resolution<=0||!std::isfinite(resolution*resolution))throw std::runtime_error("Raster grid budget exceeded");
  uint64_t memory=p.at("memoryMiB");if(memory<64||memory>1024||tileCount*p.at("products").size()*16>memory*1024*1024/4)throw std::runtime_error("Invalid raster memory budget");
  auto output=path(req.at("output").at("directory"));fs::create_directories(output);auto work=output/".raster";if(!fs::create_directory(work))throw std::runtime_error("Raster workspace already exists");Cleanup cleanup{work};
  SortedPoints sorted(work,size_t(memory*1024*1024/4/sizeof(Record)));sorted.request=req;PointQuery query(req.at("input").value("query",J()));J condition={{"field",field.at("id")},{"type",field.at("type")},{"element",field.value("element",0)}};
  int64_t minCol=grid.at("minCol"),minRow=grid.at("minRow");auto bounds=grid.at("bounds").get<std::array<double,4>>();uint64_t points=0,missing=0;
  cloud.scan([&](Point& pt){if(!query.hit(cloud,pt))return;double x=pt.xyz[0]+cloud.offset[0],y=pt.xyz[1]+cloud.offset[1];if(x<bounds[0]||y<bounds[1]||x>bounds[2]||y>bounds[3])return;
    double col=std::floor(x/resolution)-double(minCol),row=double(height-1)-(std::floor(y/resolution)-double(minRow));if(!std::isfinite(col)||!std::isfinite(row)||col<0||row<0||col>=width||row>=height)return;
    auto c=uint32_t(col),r=uint32_t(row);J raw=cloud.query_value(pt,condition);double v=raw.is_null()?nan:raw.get<double>();if(!std::isfinite(v))missing++;points++;sorted.add({uint64_t(r/side)*cols+c/side,(r%side)*side+c%side,v});
  },req);auto file=sorted.finish(req);std::ifstream input(file,std::ios::binary);if(!input)throw std::runtime_error("Cannot read sorted raster");
  int epsg=p.value("epsg",0);if(epsg<0||epsg>32766)throw std::runtime_error("Unsupported raster EPSG code");
  std::vector<std::unique_ptr<Image>> images;J products=J::array();for(auto& name:p.at("products")){std::string product=name;if(product!="min"&&product!="max"&&product!="mean"&&product!="stddev"&&product!="count"&&product!="density")throw std::runtime_error("Invalid raster product");images.push_back(std::make_unique<Image>(output/(product+".tif"),product,grid,epsg));products.push_back({{"product",product},{"file",product+".tif"}});}
  if(images.empty()||images.size()>6)throw std::runtime_error("Invalid raster products");std::string preview=p.value("preview",images.front()->product);
  fs::create_directory(output/"preview");std::ofstream catalog(output/"tiles.bin",std::ios::binary);std::vector<Cell> cells(side*side);std::vector<double> data(side*side,nan);uint64_t occupied=0,validCells=0;double minimum=inf,maximum=-inf;Record next;bool available=get(input,next);
  for(uint64_t tile=0;tile<tileCount;tile++){check_cancel(req);std::fill(cells.begin(),cells.end(),Cell{});bool active=false;
    uint64_t read=0;while(available&&next.tile==tile){cells.at(next.cell).add(next.value);active=true;available=get(input,next);if((++read&4095)==0)check_cancel(req);}
    for(auto& image:images){for(size_t i=0;i<cells.size();i++)data[i]=value(cells[i],image->product,resolution*resolution);image->write(tile,data);}
    if(active){occupied++;double low=inf,high=-inf;std::vector<float> small(64*64,std::numeric_limits<float>::quiet_NaN());std::array<double,4096> sums{};std::array<uint32_t,4096> counts{};
      for(uint32_t i=0;i<cells.size();i++){if(cells[i].points)validCells++;double v=value(cells[i],preview,resolution*resolution);if(!std::isfinite(v))continue;low=std::min(low,v);high=std::max(high,v);size_t index=(i/side/4)*64+(i%side/4);counts[index]++;sums[index]=std::lerp(sums[index],v,1./counts[index]);}
      for(size_t i=0;i<small.size();i++)if(counts[i]&&std::abs(sums[i])<=std::numeric_limits<float>::max())small[i]=float(sums[i]);
      std::ofstream f(output/"preview"/(std::to_string(tile)+".f32"),std::ios::binary);f.write(reinterpret_cast<const char*>(small.data()),std::streamsize(small.size()*4));f.close();if(!f)throw std::runtime_error("Cannot finish raster preview");
      catalog.write(reinterpret_cast<const char*>(&tile),8);catalog.write(reinterpret_cast<const char*>(&low),8);catalog.write(reinterpret_cast<const char*>(&high),8);if(!catalog)throw std::runtime_error("Cannot write raster catalog");minimum=std::min(minimum,low);maximum=std::max(maximum,high);
    }progress("raster-tiles",tile+1,tileCount);
  }
  for(auto& image:images)image->finish();catalog.close();if(!catalog)throw std::runtime_error("Cannot finish raster catalog");
  return {{"grid",grid},{"products",products},{"preview",preview},{"occupiedTiles",occupied},{"validCells",validCells},{"points",points},{"missingValues",missing},{"scannedPoints",cloud.count},{"nodes",cloud.nodes},{"sourceScans",1},{"min",std::isfinite(minimum)?J(minimum):J()},{"max",std::isfinite(maximum)?J(maximum):J()},{"crs",p.value("crs",std::string())},{"noData","NaN"},{"pixelInterpretation","area"},{"densityUnit","points/source-unit^2"},{"aggregation","float64"},{"peakRssBytes",peak_memory()},{"backend","cpp-libtiff"}};
}
}
int main(int argc,char** argv){using namespace sl;try{if(argc!=3||std::string(argv[1])!="--request")throw std::runtime_error("Expected --request <file>");auto req=read_json(path(argv[2]));if(req.at("protocolVersion")!=1||req.at("algorithm")!="pointcloud.raster")throw std::runtime_error("Invalid raster protocol");Cloud cloud(req.at("input"));auto result=run_raster(cloud,req);check_cancel(req);result["protocolVersion"]=1;result["algorithm"]="pointcloud.raster";write_json(path(req.at("resultFile")),result);return 0;}catch(const std::exception& e){event({{"type","error"},{"message",e.what()}});return 1;}}
