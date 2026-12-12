// Independent minimal reader for little-endian tiled Float64 BigTIFF + TIFF LZW.
import assert from 'node:assert/strict';
export function tiffImage(bytes){
  assert.equal(bytes.toString('ascii',0,2),'II');assert.equal(bytes.readUInt16LE(2),43);
  const at=Number(bytes.readBigUInt64LE(8)),count=Number(bytes.readBigUInt64LE(at)),fields=new Map(),sizes={2:1,3:2,4:4,12:8,16:8};
  for(let i=0;i<count;i++){const p=at+8+i*20,id=bytes.readUInt16LE(p),type=bytes.readUInt16LE(p+2),n=Number(bytes.readBigUInt64LE(p+4)),size=n*sizes[type],offset=size<=8?p+12:Number(bytes.readBigUInt64LE(p+12));fields.set(id,{type,n,bytes:bytes.subarray(offset,offset+size)});}
  const number=(id,i=0)=>{const field=fields.get(id);return field.type===3?field.bytes.readUInt16LE(i*2):field.type===4?field.bytes.readUInt32LE(i*4):Number(field.bytes.readBigUInt64LE(i*8));};
  const tile=id=>{
    const start=number(324,id),size=number(325,id),data=bytes.subarray(start,start+size);let bit=0,width=9,next=258,previous=null,dictionary=Array.from({length:258},(_,i)=>i<256?[i]:null),out=[];
    const code=()=>{let n=0;for(let i=0;i<width;i++){n=(n<<1)|((data[bit>>3]>>(7-(bit&7)))&1);bit++;}return n;};
    while(bit+width<=data.length*8){const n=code();if(n===256){width=9;next=258;previous=null;dictionary=Array.from({length:258},(_,i)=>i<256?[i]:null);continue;}if(n===257)break;
      const entry=dictionary[n]||(n===next&&previous?[...previous,previous[0]]:null);assert.ok(entry,'invalid LZW code');for(const b of entry)out.push(b);
      if(previous&&next<4096){dictionary[next++]=[...previous,entry[0]];if(next===(1<<width)-1&&width<12)width++;}previous=entry;
    }return Buffer.from(out);
  };
  return {fields,number,tile};
}
