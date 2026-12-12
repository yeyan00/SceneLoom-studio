#pragma once
#include "common.hpp"
namespace sl {
// Accepts effective source states after filtering/grouping. Voxel reduction is
// associative across external runs and retains an original record, never a centroid.
class ExportSampler {
  struct Impl;std::unique_ptr<Impl> impl;
public:
  using Visit=std::function<void(Point&,uint64_t)>;
  ExportSampler(Cloud&,const J&,const fs::path&,Visit);
  ~ExportSampler();
  void add(Point&,uint64_t group=0);
  J finish();
};
J scan_export_points(Cloud&,const J&,const PointQuery&,const std::function<void(Point&)>&);
}
