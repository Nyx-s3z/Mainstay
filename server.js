const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const KEY=process.env.STEAM_API_KEY||'',PORT=process.env.PORT||3000;
const BASE=process.env.PUBLIC_URL||(process.env.RAILWAY_PUBLIC_DOMAIN?'https://'+process.env.RAILWAY_PUBLIC_DOMAIN:'http://localhost:'+PORT);
const SECRET=process.env.SESSION_SECRET||KEY||crypto.randomBytes(32).toString('hex');
const sign=v=>crypto.createHmac('sha256',SECRET).update(v).digest('hex');
const OPENID='https://steamcommunity.com/openid/login',NS='http://specs.openid.net/auth/2.0';
const RETURN=BASE+'/auth/steam/return';
const FILES={'/':['index.html','text/html; charset=utf-8'],'/index.html':['index.html','text/html; charset=utf-8'],
'/manifest.json':['manifest.json','application/manifest+json'],'/sw.js':['sw.js','text/javascript'],'/icon.png':['icon.png','image/png']};
function send(res,code,body,type='application/json',headers={}){res.writeHead(code,{'Content-Type':type,...headers});res.end(body)}
const go=(res,to,headers={})=>send(res,302,'','text/plain',{Location:to,...headers});
function user(req){
  const m=/(?:^|; )sid=(\d{17})\.([a-f0-9]{64})/.exec(req.headers.cookie||'');
  return m&&crypto.timingSafeEqual(Buffer.from(sign(m[1])),Buffer.from(m[2]))?m[1]:null;
}
const art=new Map();
http.createServer(async(req,res)=>{
  try{
    const u=new URL(req.url,BASE);
    if(u.pathname==='/auth/steam'){
      const id=NS+'/identifier_select';
      return go(res,OPENID+'?'+new URLSearchParams({'openid.ns':NS,'openid.mode':'checkid_setup','openid.return_to':RETURN,'openid.realm':BASE,'openid.identity':id,'openid.claimed_id':id}));
    }
    if(u.pathname==='/auth/steam/return'){
      const p=new URLSearchParams(u.search),signed=(p.get('openid.signed')||'').split(',');
      const id=/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(p.get('openid.claimed_id')||'');
      if(!id||p.get('openid.return_to')!==RETURN||!signed.includes('claimed_id')||!signed.includes('return_to'))return go(res,'/?steam=failed');
      p.set('openid.mode','check_authentication');
      const check=await (await fetch(OPENID,{method:'POST',body:p})).text();
      if(!/is_valid\s*:\s*true/.test(check))return go(res,'/?steam=failed');
      const secure=BASE.startsWith('https')?'; Secure':'';
      return go(res,'/?steam=ok',{'Set-Cookie':`sid=${id[1]}.${sign(id[1])}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}`});
    }
    if(u.pathname==='/api/steam/games'){
      const id=user(req);
      if(!id)return send(res,401,'{"error":"Sign in with Steam first."}');
      if(!KEY)return send(res,500,'{"error":"Add STEAM_API_KEY in Railway Variables."}');
      const r=await fetch('https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?'+new URLSearchParams({key:KEY,steamid:id,include_appinfo:'1',include_played_free_games:'1',format:'json'}));
      if(!r.ok)return send(res,502,'{"error":"Steam did not answer. Check your API key."}');
      const games=(await r.json()).response?.games;
      if(!games)return send(res,403,'{"error":"Set your Steam Game details privacy to Public."}');
      return send(res,200,JSON.stringify(games.map(g=>({appid:g.appid,name:g.name}))));
    }

    if(u.pathname==='/api/game-details'){
      const name=(u.searchParams.get('name')||'').slice(0,100),gameUrl=u.searchParams.get('url')||'';
      if(!name)return send(res,400,JSON.stringify({error:'Game name is required.'}));
      let data=null,appId=(/\/app\/(\d+)/.exec(gameUrl)||[])[1];
      try{
        if(!appId){const search=await fetch('https://store.steampowered.com/api/storesearch/?'+new URLSearchParams({term:name,l:'english',cc:'US'}));if(search.ok){const items=(await search.json()).items||[],hit=items.find(x=>x.name.toLowerCase()===name.toLowerCase())||items[0];if(hit)appId=String(hit.id)}}
        if(appId){const response=await fetch('https://store.steampowered.com/api/appdetails?'+new URLSearchParams({appids:appId,l:'english',cc:'US'}));if(response.ok){const payload=await response.json();if(payload[appId]?.success)data=payload[appId].data}}
      }catch(e){console.error('Steam metadata:',e.message)}
      if(data){
        const cats=(data.categories||[]).map(x=>x.description),multi=cats.some(x=>/multi-player|co-op|pvp|online/i.test(x)),single=cats.some(x=>/single-player/i.test(x)),input=[];
        if(cats.some(x=>/controller/i.test(x)))input.push('Controller');
        if(data.platforms?.windows||data.platforms?.mac||data.platforms?.linux)input.push('Keyboard & mouse');
        return send(res,200,JSON.stringify({publisher:(data.publishers||[]).join(', '),developer:(data.developers||[]).join(', '),input:input.join(' / ')||'See platform requirements',players:multi&&single?'Single-player and multiplayer':multi?'Multiplayer':'Single-player',releaseDate:data.release_date?.date||'',genre:(data.genres||[]).map(x=>x.description).join(', '),description:(data.detailed_description||data.about_the_game||'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/\s+/g,' ').trim(),art:data.header_image||''}));
      }
      try{
        const r=await fetch('https://itunes.apple.com/search?'+new URLSearchParams({term:name,entity:'software',limit:'8',country:'us'}));
        if(r.ok){const results=(await r.json()).results||[],word=name.toLowerCase(),hit=results.find(x=>x.trackName.toLowerCase()===word)||results.find(x=>x.trackName.toLowerCase().includes(word))||results[0];if(hit)return send(res,200,JSON.stringify({publisher:hit.sellerName||hit.artistName||'',developer:hit.artistName||'',input:'Touchscreen; controller support varies',players:'Not listed',releaseDate:hit.releaseDate?new Date(hit.releaseDate).toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric'}):'',genre:hit.primaryGenreName||'',description:hit.description||'',art:hit.artworkUrl512||''}))}
      }catch(e){console.error('App Store metadata:',e.message)}
      return send(res,200,JSON.stringify({}));
    }
    if(u.pathname==='/api/art'){
      const term=(u.searchParams.get('term')||'').slice(0,60);
      if(!art.has(term)){
        const r=await fetch('https://itunes.apple.com/search?'+new URLSearchParams({term,entity:'software',limit:'5',country:'us'}));
        if(!r.ok)return send(res,200,'{}');
        const word=term.toLowerCase().split(/[ :]/)[0];
        const hit=(await r.json()).results.find(x=>x.trackName.toLowerCase().includes(word));
        if(art.size>500)art.clear();
        art.set(term,hit?.artworkUrl512||'');
      }
      return send(res,200,JSON.stringify({url:art.get(term)}));
    }
    const own=/^\/icons\/([a-z0-9-]+\.png)$/.exec(u.pathname);
    if(own){const file=path.join(__dirname,'public','icons',own[1]);return fs.existsSync(file)?send(res,200,fs.readFileSync(file),'image/png'):send(res,404,'','text/plain')}
    const f=FILES[u.pathname];
    if(!f)return send(res,404,'Not found','text/plain');
    send(res,200,fs.readFileSync(path.join(__dirname,'public',f[0])),f[1]);
  }catch(e){console.error(e.message);send(res,500,'{"error":"Server error"}')}
}).listen(PORT,'0.0.0.0');
