import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {resolve,sep,extname} from "node:path";
import {fileURLToPath} from "node:url";
const root=resolve(fileURLToPath(new URL("../dist/",import.meta.url))),mime={".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".txt":"text/plain; charset=utf-8",".wasm":"application/wasm",".webm":"video/webm",".pcm":"application/octet-stream",".mp3":"audio/mpeg"};
await import("./build.mjs");
createServer(async(req,res)=>{try{const p=decodeURIComponent(new URL(req.url,"http://localhost").pathname);const file=resolve(root,"."+ (p==="/"?"/index.html":p));if(!file.startsWith(root+sep)||!mime[extname(file)]){res.writeHead(404);return res.end("Not found");}const data=await readFile(file);res.writeHead(200,{"Content-Type":mime[extname(file)],"X-Content-Type-Options":"nosniff"});res.end(data);}catch{res.writeHead(404);res.end("Not found");}}).listen(Number(process.env.PORT)||4173,"0.0.0.0",()=>console.log("Frameflow local development server"));
