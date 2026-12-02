/* Luna 2.0, L4 — read the ONE expected JSON file from a GitHub Actions artifact ZIP.
 * Independent of the GitHub API. Rejects: anything but exactly one member, another file
 * name, encryption, unknown compression, sizes over the limit (before and after inflating),
 * out-of-bounds offsets. Returns the member's raw bytes (the caller hashes and parses them). */
const decoder=new TextDecoder('utf-8',{fatal:true});
const u16=(dv,o)=>dv.getUint16(o,true),u32=(dv,o)=>dv.getUint32(o,true);
async function extractSingleMember(input,{name,maxArchive=1048576,maxMember=524288}){
 const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
 if(bytes.byteLength<22||bytes.byteLength>maxArchive)throw Error('artifact_size_denied');
 const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let eocd=-1;
 for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(u32(dv,i)===0x06054b50){eocd=i;break}
 if(eocd<0)throw Error('zip_directory_missing');
 const count=u16(dv,eocd+10),dir=u32(dv,eocd+16);
 if(count!==1||u16(dv,eocd+8)!==1||dir+46>bytes.length)throw Error('artifact_file_count_denied');
 if(u32(dv,dir)!==0x02014b50)throw Error('zip_directory_invalid');
 const flags=u16(dv,dir+8),method=u16(dv,dir+10),compressed=u32(dv,dir+20),size=u32(dv,dir+24),
  nameLen=u16(dv,dir+28),extraLen=u16(dv,dir+30),commentLen=u16(dv,dir+32),local=u32(dv,dir+42);
 if(dir+46+nameLen+extraLen+commentLen>bytes.length)throw Error('zip_directory_bounds');
 let member;try{member=decoder.decode(bytes.subarray(dir+46,dir+46+nameLen))}catch(_){throw Error('artifact_member_denied')}
 if(member!==name||(flags&1)!==0||![0,8].includes(method)||compressed>maxMember||size>maxMember||size<2)throw Error('artifact_member_denied');
 if(local+30>bytes.length||u32(dv,local)!==0x04034b50)throw Error('zip_local_header_invalid');
 const begin=local+30+u16(dv,local+26)+u16(dv,local+28);
 if(begin+compressed>bytes.length)throw Error('zip_member_bounds');
 const chunk=bytes.slice(begin,begin+compressed);
 let out;
 if(method===0)out=chunk;
 else{
  const stream=new Blob([chunk]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader=stream.getReader(),parts=[];let total=0;
  for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;
   if(total>maxMember){try{await reader.cancel()}catch(_){}throw Error('zip_member_size_mismatch')}parts.push(value)}
  out=new Uint8Array(total);let o=0;for(const p of parts){out.set(p,o);o+=p.length}
 }
 if(out.length!==size)throw Error('zip_member_size_mismatch');
 return out;
}
export {extractSingleMember};
