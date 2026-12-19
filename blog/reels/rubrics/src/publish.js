const B='C:/Users/nariman_ospanov/Downloads/bbooster/';const db=require(B+'scripts/db.js');const blob=require(B+'scripts/azure-blob.js');const fs=require('fs');
const O='C:/Users/nariman_ospanov/Downloads/bbooster/blog/reels/rubrics/out/';const caps=require(O+'captions.json');
const G='https://graph.instagram.com/v23.0';
const call=async(m,u,p,t)=>{const q=new URLSearchParams({...p,access_token:t});const r=await fetch(G+u+(m==='GET'?'?'+q:''),m==='GET'?{}:{method:'POST',body:q});return r.json();};
(async()=>{const a=(await db.instaAccounts()).find(x=>x.acc===(process.env.IG_ACC||'nariman'));
for(const n of process.argv.slice(2)){
 const name='reels/trial/rub_'+n+'_'+Date.now()+'.mp4';
 await blob.put(name,fs.readFileSync(O+n+'.mp4'),'video/mp4');
 const c=await call('POST','/'+a.ig_user_id+'/media',{media_type:'REELS',video_url:blob.publicUrl(name),caption:caps[n],share_to_feed:'false',trial_params:JSON.stringify({graduation_strategy:'SS_PERFORMANCE'})},a.token);
 if(!c.id){console.log(n,'CREATE ERR',JSON.stringify(c));continue}
 let ok=false;for(let i=0;i<90;i++){const s=await call('GET','/'+c.id,{fields:'status_code,status'},a.token);if(s.status_code==='FINISHED'){ok=true;break}if(s.status_code==='ERROR'){console.log(n,'PROC ERR',JSON.stringify(s));break}await new Promise(r=>setTimeout(r,5000));}
 if(!ok)continue;
 const p=await call('POST','/'+a.ig_user_id+'/media_publish',{creation_id:c.id},a.token);
 if(!p.id){console.log(n,'PUB ERR',JSON.stringify(p));continue}
 const l=await call('GET','/'+p.id,{fields:'permalink'},a.token);console.log(n,'PUBLISHED',p.id,l.permalink);}
process.exit(0)})().catch(e=>{console.log('ERR',e.message);process.exit(1)});
