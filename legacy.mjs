import 'dotenv/config';
const BASE='http://localhost:5000/api';
async function req(path,opts={}){const r=await fetch(BASE+path,{method:opts.method||'GET',headers:{'Content-Type':'application/json',...(opts.token?{Authorization:'Bearer '+opts.token}:{})},body:opts.body?JSON.stringify(opts.body):undefined});const d=await r.json().catch(()=>({}));if(!r.ok) throw new Error(`${r.status} ${JSON.stringify(d)}`);return d;}
const teacherToken=(await req('/auth/login',{method:'POST',body:{email:'teacher@university.edu',password:'Teacher@12345'}})).data.token;
const now=Date.now();
// quiz without academic fields
const quiz=await req('/quizzes',{method:'POST',token:teacherToken,body:{title:'Legacy Quiz '+now,subject:'Legacy Subject',subjectName:'Legacy Subject',subjectCode:'LS-101',durationMinutes:10,totalMarks:5,passingMarks:3,startTime:new Date(now-3600000).toISOString(),endTime:new Date(now+86400000).toISOString(),attemptsAllowed:1}});
const quizId=quiz.data.quiz.id;
await req(`/quizzes/${quizId}/questions`,{method:'POST',token:teacherToken,body:{text:'Q?',options:['A','B'],correctOptionIndex:0}});
await req(`/quizzes/${quizId}/publish`,{method:'PATCH',token:teacherToken});
console.log('legacy quiz published',quizId);

// student with full academic info
const sEmail=`legacy.${now}@u.edu`;
await req('/users',{method:'POST',token:teacherToken,body:{name:'Legacy Student',email:sEmail,password:'Pass@12345',studentId:`L-${now}`,university:'X University',department:'Y Dept',semester:'3rd',section:'Z',subjectName:'Other Subject'}});
const sToken=(await req('/auth/login',{method:'POST',body:{email:sEmail,password:'Pass@12345'}})).data.token;
const subjects=(await req('/quizzes/student/subjects',{token:sToken})).data.subjects;
console.log('subjects count:', subjects.length, subjects);
const available=(await req('/quizzes/student/available?limit=100',{token:sToken})).data.quizzes;
console.log('available count:', available.length, available.map(q=>q.title));

// cleanup
await req(`/quizzes/${quizId}`,{method:'DELETE',token:teacherToken});
const u=await req(`/users?search=${encodeURIComponent(sEmail)}`,{token:teacherToken});
await req(`/users/${u.data.users[0].id}`,{method:'DELETE',token:teacherToken});
console.log('cleanup');
