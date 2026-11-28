import 'dotenv/config';
const BASE='http://localhost:5000/api';
async function req(path,opts={}){const r=await fetch(BASE+path,{method:opts.method||'GET',headers:{'Content-Type':'application/json',...(opts.token?{Authorization:'Bearer '+opts.token}:{})},body:opts.body?JSON.stringify(opts.body):undefined});const t=await r.text();console.log(opts.method||'GET',path,'->',r.status);console.log(t.slice(0,500));return t;}
const adminToken=(await req('/auth/login',{method:'POST',body:{email:'admin@university.edu',password:'Admin@12345'}})).data?.token || (JSON.parse(await req('/auth/login',{method:'POST',body:{email:'admin@university.edu',password:'Admin@12345'}}))).data.token;
await req('/quizzes/6af0d20e8b8fdf5ca1b6ee49/extraction',{token:adminToken});
