export function queryFixture() {
  const metadata = { scale:[.0001,.0001,.0001],offset:[1000000,2000000,50],attributes:[
    ['position','int32',12,3],['classification','uint8',1,1],['sampleID','uint32',4,1],['gps-time','double',8,1],['serial','uint64',8,1],['missing','double',8,1],
  ].map(([name,type,size,numElements])=>({name,type,size,numElements})) };
  const raw = new ArrayBuffer(41), view = new DataView(raw);
  [123456789,20,30].forEach((v,k)=>view.setInt32(k*4,v,true));view.setUint8(12,2);view.setUint32(13,30000001,true);
  view.setFloat64(17,1000000000.125,true);view.setBigUint64(25,9007199254740995n,true);view.setFloat64(33,NaN,true);
  return {metadata,raw};
}
export const predicate = (field,type,op,value) => ({kind:'predicate',version:1,match:'all',conditions:[{field,type,op,value}]});
