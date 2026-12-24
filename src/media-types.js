/** Identify supported browser-decoded media without trusting user-controlled extensions alone. */
export async function classifyMedia(file){
  const type=file.type.toLowerCase(),name=file.name.toLowerCase();
  if(type.startsWith("video/") || /\.(mp4|m4v|mov|webm|ogv)$/.test(name))return "video";
  if(type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|avif)$/.test(name))return "image";
  const b=new Uint8Array(await file.slice(0,16).arrayBuffer());
  const ascii=(start,end)=>String.fromCharCode(...b.slice(start,end));
  if(b.length>=4&&b[0]===0x1a&&b[1]===0x45&&b[2]===0xdf&&b[3]===0xa3)return "video";
  if(ascii(4,8)==="ftyp"||ascii(0,4)==="OggS")return "video";
  if(b[0]===0x89&&ascii(1,4)==="PNG"||b[0]===0xff&&b[1]===0xd8||ascii(0,3)==="GIF"||ascii(0,4)==="RIFF"&&ascii(8,12)==="WEBP")return "image";
  return null;
}
