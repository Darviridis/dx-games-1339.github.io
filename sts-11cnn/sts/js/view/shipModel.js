/* Ship models (view data, no three.js). Ported unchanged from the reference arena (scaling_arena_v11, "Craft Generation" formulas 1 and 2),
   which has authority over the older generator of step 5. A craft is a set of cuboid sections plus a thruster; the generator is deterministic
   from its seed, and the result is scaled so the craft's bounding diagonal equals its class diameter (STS.data.view.classes.od).
   Ship frame: +Z is the nose, +Y is up, X is the beam; the origin is the centre of the footprint at the ship's lowest point.
   STS.shipModel.shipSpec(hullId) -> { boxes: [{ c, h }], thr: { c, h, trail }, cy, radius, length, width, height, diameter, ... } (map units). */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};

  // ---- generator, verbatim from the reference (lines "CRAFT GENERATOR") ----
const CFG0 = {
    Eref:1, refSize:3, exp:1.35, fRatio:2/3,
    lwMin:2.5, lwMax:3.5, wTop:55, wSide:30, wUnder:15,
    fL:[1.4,3.2], fW:[.65,1.15], fH:[.5,1.05],
    dL:[.45,1.15], dW:[.4,1.0], dH:[.35,.9],
    thrThick:.06, thrGap:.03, trailLen:2.4,
    bL:[1.6,2.6], bW:[.45,.8], bH:[.45,.85],
    wL:[1.1,2.0], wT:[.14,.3], wH:[1.0,1.9],
    lhMin:.62, lhMax:.85, whMin:.16, whMax:.28,
    antChance:.45
  };
  function hashSeed(s){ if(typeof s==='number'&&isFinite(s)) return Math.floor(s)>>>0;
    let h=2166136261; s=String(s); for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)>>>0;} return h>>>0; }
  function mulberry32(a){ return()=>{ a=(a+0x6D2B79F5)>>>0; let t=a; t=Math.imul(t^(t>>>15),t|1); t^=t+Math.imul(t^(t>>>7),t|61); return((t^(t>>>14))>>>0)/4294967296; }; }
  const spatialUnit=(size,cfg)=>cfg.Eref*Math.pow(size/cfg.refSize,cfg.exp);
  const EPS=1e-5;
  const rnd=(r,a,b)=>a+r()*(b-a);
  function aabbIntersect(A,B){
    return Math.abs(A.x-B.x) < (A.length+B.length)/2 - EPS
        && Math.abs(A.y-B.y) < (A.height+B.height)/2 - EPS
        && Math.abs(A.z-B.z) < (A.width +B.width )/2 - EPS;
  }
  function surfaceContact(A,B){
    if(aabbIntersect(A,B)) return false;
    const dx=Math.abs(A.x-B.x), sx=(A.length+B.length)/2;
    const dy=Math.abs(A.y-B.y), sy=(A.height+B.height)/2;
    const dz=Math.abs(A.z-B.z), sz=(A.width +B.width )/2;
    const touchX = Math.abs(dx-sx) <= EPS*10, touchY = Math.abs(dy-sy) <= EPS*10, touchZ = Math.abs(dz-sz) <= EPS*10;
    const ovX = dx < sx + EPS*10, ovY = dy < sy + EPS*10, ovZ = dz < sz + EPS*10;
    return (touchX && ovY && ovZ) || (touchY && ovX && ovZ) || (touchZ && ovX && ovY);
  }
  function anyIntersect(sec, list){ return list.some(o=>aabbIntersect(sec,o)); }
  function contactsAny(sec, list){ return list.some(o=>surfaceContact(sec,o)); }
  function connectedSections(list){
    if(!list.length) return true;
    const n=list.length, seen=new Set([0]), q=[0];
    while(q.length){ const i=q.pop(); for(let j=0;j<n;j++) if(!seen.has(j)&&surfaceContact(list[i],list[j])){ seen.add(j); q.push(j); } }
    return seen.size===n;
  }
  function dimFactors(r, ranges){ return { L: rnd(r, ranges[0][0], ranges[0][1]), W: rnd(r, ranges[1][0], ranges[1][1]), H: rnd(r, ranges[2][0], ranges[2][1]) }; }
  function worldBounds(list){
    const b={x0:1e9,x1:-1e9,y0:1e9,y1:-1e9,z0:1e9,z1:-1e9};
    for(const s of list){
      b.x0=Math.min(b.x0, s.x - s.length/2); b.x1=Math.max(b.x1, s.x + s.length/2);
      b.y0=Math.min(b.y0, s.y - s.height/2); b.y1=Math.max(b.y1, s.y + s.height/2);
      b.z0=Math.min(b.z0, s.z - s.width/2);  b.z1=Math.max(b.z1, s.z + s.width/2);
    }
    return b;
  }
  function planFunctional(Nf, U, r, cfg){
    const sections = [];
    const fRanges = [cfg.fL, cfg.fW, cfg.fH];
    let spineN = Math.max(1, Math.round(Nf * (0.4 + r() * 0.15)));
    if (spineN > Nf) spineN = Nf;
    let remaining = Nf - spineN;
    let xCursor = 0;
    for (let i = 0; i < spineN; i++) {
      const df = dimFactors(r, fRanges);
      const len = df.L * U * (1.1 + r() * 0.35), height = df.H * U * (0.9 + r() * 0.15), width = df.W * U * (0.75 + r() * 0.25);
      sections.push({ kind:'functional', x:xCursor + len/2, y:0, z:0, length:len, height, width });
      xCursor += len;
    }
    const pairBudget = Math.floor(remaining / 2);
    for (let k = 0; k < pairBudget; k++) {
      const df = dimFactors(r, fRanges);
      const len = df.L * U * (0.65 + r() * 0.4), height = df.H * U * (0.8 + r() * 0.25), width = df.W * U * (0.85 + r() * 0.35);
      const spine = sections.filter(s => Math.abs(s.z) < EPS);
      const attach = spine[Math.floor(r() * spine.length)] || sections[0];
      const zOff = attach.width / 2 + width / 2, xOff = (r() - 0.5) * attach.length * 0.5;
      const left = { kind:'functional', x:attach.x + xOff, y:0, z:-zOff, length:len, height, width };
      const right = { kind:'functional', x:attach.x + xOff, y:0, z:zOff, length:len, height, width };
      for (const side of [left, right]) {
        let tries = 0;
        while (anyIntersect(side, sections) && tries++ < 12) side.z += Math.sign(side.z || 1) * U * 0.12;
        if (!anyIntersect(side, sections) && contactsAny(side, sections)) sections.push(side);
      }
    }
    remaining = Nf - sections.length;
    let guard = 0;
    while (sections.length < Nf && guard++ < Nf * 4) {
      const df = dimFactors(r, fRanges);
      const len = df.L * U * (0.7 + r() * 0.4), height = df.H * U, width = df.W * U * (0.7 + r() * 0.3);
      const mode = r();
      let s;
      if (mode < 0.45) {
        const base = sections.filter(o => Math.abs(o.z) < U * 0.4);
        const attach = base[Math.floor(r() * base.length)] || sections[0];
        s = { kind:'functional', x:attach.x + (r() - 0.5) * attach.length * 0.3, y:attach.y + attach.height / 2 + height / 2, z:0, length:len, height, width };
      } else if (mode < 0.7) {
        const maxX = Math.max(...sections.map(o => o.x + o.length / 2));
        s = { kind:'functional', x:maxX + len / 2, y:0, z:0, length:len, height, width };
      } else {
        const side = r() < 0.5 ? 1 : -1;
        const attach = sections[Math.floor(r() * sections.length)];
        s = { kind:'functional', x:attach.x + (r() - 0.5) * attach.length * 0.4, y:0, z:side * (Math.abs(attach.z) + attach.width / 2 + width / 2), length:len * 0.9, height, width };
      }
      if (!anyIntersect(s, sections) && contactsAny(s, sections)) sections.push(s);
      else {
        const attach = sections[Math.floor(r() * sections.length)];
        s = { kind:'functional', x:attach.x, y:attach.y + attach.height / 2 + height / 2, z:attach.z, length:Math.min(len, attach.length * 0.9), height, width:Math.min(width, attach.width * 0.9) };
        if (!anyIntersect(s, sections) && contactsAny(s, sections)) sections.push(s);
      }
    }
    while (sections.length > Nf) {
      const ranked = sections.map((s, i) => ({ i, score: Math.abs(s.z) * 5 + (s.y > 0 ? 2 : 0) + r() * 0.1 })).sort((a, b) => b.score - a.score);
      let removed = false;
      for (const { i } of ranked) {
        const rest = sections.filter((_, j) => j !== i);
        if (connectedSections(rest)) { sections.splice(i, 1); removed = true; break; }
      }
      if (!removed) break;
    }
    if (sections.length !== Nf || !connectedSections(sections)) {
      sections.length = 0; xCursor = 0;
      for (let i = 0; i < Nf; i++) {
        const df = dimFactors(r, fRanges);
        const len = df.L * U * (1.0 + r() * 0.4), height = df.H * U, width = df.W * U * (0.8 + r() * 0.3);
        sections.push({ kind:'functional', x:xCursor + len / 2, y:i > 0 && r() < 0.25 ? U * 0.4 : 0, z:0, length:len, height, width });
        if (i > 0) { const prev = sections[i - 1], need = (prev.length + len) / 2, actual = sections[i].x - prev.x; if (actual > need + EPS) sections[i].x = prev.x + need; }
        xCursor = sections[i].x + sections[i].length / 2;
      }
    }
    if (sections.length) {
      const cx = sections.reduce((s, o) => s + o.x, 0) / sections.length, cy = sections.reduce((s, o) => s + o.y, 0) / sections.length, cz = sections.reduce((s, o) => s + o.z, 0) / sections.length;
      sections.forEach(s => { s.x -= cx; s.y -= cy; s.z -= cz; });
    }
    return sections.slice(0, Nf);
  }
  function placeDecorative(hull, Nd, U, r, cfg, opts){
    opts = opts || {};
    const sections = hull.slice(), dRanges=[cfg.dL, cfg.dW, cfg.dH];
    const dirs = [ {dx:0,dy:1,dz:0,cat:'top'}, {dx:0,dy:-1,dz:0,cat:'under'}, {dx:1,dy:0,dz:0,cat:'side'}, {dx:-1,dy:0,dz:0,cat:'side'}, {dx:0,dy:0,dz:1,cat:'side'}, {dx:0,dy:0,dz:-1,cat:'side'} ];
    for(let n=0;n<Nd;n++){
      const candidates=[];
      for(const base of sections){
        for(const d of dirs){
          const df=dimFactors(r, dRanges);
          let len = df.L * U;
          if(opts.x0!=null) len = Math.min(len, (opts.x1-opts.x0)*0.9);
          const height = df.H * U, width = df.W * U;
          let x=base.x, y=base.y, z=base.z;
          if(d.dx===1)  x = base.x + base.length/2 + len/2;
          if(d.dx===-1) x = base.x - base.length/2 - len/2;
          if(d.dy===1)  y = base.y + base.height/2 + height/2;
          if(d.dy===-1) y = base.y - base.height/2 - height/2;
          if(d.dz===1)  z = base.z + base.width/2 + width/2;
          if(d.dz===-1) z = base.z - base.width/2 - width/2;
          if(d.dy!==0){ x += (r()-.5)*base.length*0.35; z += (r()-.5)*base.width*0.35; }
          else if(d.dx!==0){ y += (r()-.5)*base.height*0.3; z += (r()-.5)*base.width*0.3; }
          else { x += (r()-.5)*base.length*0.3; y += (r()-.5)*base.height*0.3; }
          if(opts.x0!=null) x = Math.min(opts.x1-len/2, Math.max(opts.x0+len/2, x));
          const cand={kind:'decorative', x, y, z, length:len, height, width, place:d.cat};
          if(anyIntersect(cand, sections)) continue;
          if(!contactsAny(cand, sections)) continue;
          if(opts.x0!=null && (cand.x-cand.length/2 < opts.x0-EPS || cand.x+cand.length/2 > opts.x1+EPS)) continue;
          if(opts.keepout && aabbIntersect(cand, opts.keepout)) continue;
          candidates.push(cand);
        }
      }
      candidates.sort((a,b)=>a.y-b.y||a.x-b.x||a.z-b.z||a.place.localeCompare(b.place));
      if(!candidates.length) return null;
      const bb = worldBounds(sections), midZ = (bb.z0+bb.z1)/2;
      candidates.forEach(c=>{
        const sil = (c.x>=bb.x0-U && c.x<=bb.x1+U) ? 1 : 0.5;
        const topVis = c.place==='top' ? 1 : (c.place==='under' ? 0.25 : 0.6);
        const bal = 1 - Math.min(1, Math.abs(c.z - midZ) / (Math.max(1e-6, bb.z1-bb.z0) + U));
        const s = 0.4*sil + 0.35*topVis + 0.25*bal; c._w = 0.05 + s*s;
      });
      const W={top:cfg.wTop, side:cfg.wSide, under:cfg.wUnder};
      const cats = ['top','side','under'].filter(cat=>candidates.some(c=>c.place===cat));
      let tot = cats.reduce((s,c)=>s+Math.max(0,W[c]),0), cat;
      if(tot<=0) cat = cats[Math.floor(r()*cats.length)];
      else { let t=r()*tot; cat=cats[cats.length-1]; for(const c of cats){ t-=Math.max(0,W[c]); if(t<0){cat=c;break;} } }
      const pool = candidates.filter(c=>c.place===cat);
      let t = r() * pool.reduce((s,c)=>s+c._w,0), chosen = pool[pool.length-1];
      for(const c of pool){ t-=c._w; if(t<0){chosen=c;break;} }
      delete chosen._w; sections.push(chosen);
    }
    return sections;
  }
  function trailVolume(thr){ return { x: thr.x - thr.length/2 - thr.trail/2, y: thr.y, z: thr.z, length: thr.trail, height: thr.height*0.9, width: thr.width*0.9 }; }
  function placeThruster(sections, U, r, cfg, bodyIds){
    const gap = Math.max(0.015 * U, (cfg.thrGap || 0.03) * U), trail = (cfg.trailLen || 2.4) * U, faceK = 0.78 + r() * 0.16;
    const hosts = sections.slice().sort((a, b) => {
      if (bodyIds) { const k = (bodyIds.has(a.id)?0:1) - (bodyIds.has(b.id)?0:1); if (k) return k; }
      const rear = (a.x - a.length/2) - (b.x - b.length/2);
      if (Math.abs(rear) > 1e-6) return rear;
      const area = (b.height * b.width) - (a.height * a.width);
      if (Math.abs(area) > 1e-6) return area;
      return String(a.id||'').localeCompare(String(b.id||''));
    });
    function plateFor(host, extraPush){
      const height = Math.min(host.height, host.height * faceK), width = Math.min(host.width, host.width * faceK);
      let length = Math.min(host.length, height, width, host.length * 0.08, Math.min(height, width) * 0.18, Math.max(U * 0.03, (cfg.thrThick || 0.06) * U));
      if (!(length > 0 && height > 0 && width > 0)) return null;
      const x = (host.x - host.length/2) - gap - length/2 - (extraPush || 0);
      const thr = { x, y: host.y, z: host.z, length, height, width, gap, trail, hostId: host.id || null };
      if (sections.some(s => aabbIntersect(thr, s))) return null;
      if (sections.some(s => aabbIntersect(trailVolume(thr), s))) return null;
      return thr;
    }
    for (const host of hosts) { const thr = plateFor(host, 0); if (thr) return thr; }
    const host = hosts[0]; if (!host) return null;
    for (let i = 1; i <= 20; i++) { const thr = plateFor(host, i * U * 0.2); if (thr) return thr; }
    return null;
  }
  function planTornado(Nf, U, r, cfg){
    const rr=(a,b)=>rnd(r,a,b), pick=a=>a[Math.floor(r()*a.length)];
    const bL=cfg.bL, bW=cfg.bW, bH=cfg.bH, wL=cfg.wL, wT=cfg.wT, wH=cfg.wH;
    const lhLo=Math.min(cfg.lhMin,cfg.lhMax), lhHi=Math.max(cfg.lhMin,cfg.lhMax), whLo=Math.min(cfg.whMin,cfg.whMax), whHi=Math.max(cfg.whMin,cfg.whMax);
    const COST={B:1,R:1,U:1,L:1,K:1,Q:2,P:2}, CAP={B:3,R:1,U:5,L:5,K:3,Q:3,P:4};
    const cnt={B:0,R:0,U:0,L:0,K:0,Q:0,P:0}; let left=Nf;
    const take=t=>{ if(COST[t]>left||cnt[t]>=CAP[t]) return false; cnt[t]++; left-=COST[t]; return true; };
    ['B','U','L','R'].forEach(take);
    const antRoll=r(), antPick=r(); let antKind=null;
    if(Nf>=5 && antRoll<cfg.antChance){
      antKind=antPick<.4?'center':antPick<.75?'pair':'asym';
      if(antKind==='pair' && left<2) antKind='center';
      left-=(antKind==='pair'?2:1);
    }
    const antN=antKind?(antKind==='pair'?2:1):0;
    const cyc=['U','P','L','K','Q','U','L','B','P','K','Q'];
    for(let i=0,idle=0; left>0; i++){
      if(take(cyc[i%cyc.length])) idle=0;
      else if(++idle>cyc.length){ cnt.B++; left--; idle=0; }
    }
    const S=[], body=[]; let x=0;
    const addBody=(len,h,w,part)=>{ const s={kind:'functional',part,_body:true,x:x+len/2,y:0,z:0,length:len,height:h,width:w}; S.push(s); body.push(s); x+=len; return s; };
    const bodyL=rr(bL[0],bL[1])*U, bodyH=rr(bH[0],bH[1])*U, bodyW=rr(bW[0],bW[1])*U;
    const thick=Math.min(rr(wT[0],wT[1])*U, bodyW*.75);
    if(cnt.R) addBody(rr(.45,.8)*U, bodyH*rr(.55,.75), bodyW*rr(.65,.85), 'rear');
    for(let i=0;i<cnt.B;i++){ const nose=cnt.B>1&&i===cnt.B-1;
      addBody(bodyL*(nose?rr(.5,.8):rr(.9,1.1)), bodyH*(nose?rr(.6,.8):1), bodyW*(nose?rr(.7,.9):1), nose?'nose':'body'); }
    const main=body.find(s=>s.part==='body');
    const upper=[], lower=[];
    function wing(dir,n,part,o,out){
      let c=Math.min(rr(wL[0],wL[1])*U*o.chord, main.length*1.15), h=rr(wH[0],wH[1])*U*o.h;
      let le=main.x+rr(-.1,.45)*main.length, y=dir*main.height/2;
      const sw=rr(o.sw[0],o.sw[1]), taper=rr(.78,.95);
      for(let i=0;i<n;i++){
        const th=Math.max(.08*U, thick*o.thick*(1-.12*i));
        out.push({kind:'functional',part,x:le-c/2,y:y+dir*h/2,z:0,length:c,height:h,width:th});
        y+=dir*h; le-=sw*c; c=Math.max(.4*U,c*taper); h=Math.max(.45*U,h*rr(.82,1));
      }
    }
    wing( 1,cnt.U,'upper',{chord:1,  h:1,   sw:[.12,.4],  thick:.8 },upper);
    wing(-1,cnt.L,'lower',{chord:.9, h:.85, sw:[-.2,.3],  thick:1.05},lower);
    S.push(...upper,...lower);
    const fits=items=>{ const pool=S.slice(); for(const it of items){ if(anyIntersect(it,pool)||!contactsAny(it,pool)) return false; pool.push(it); } return true; };
    const tiers=()=>upper.concat(lower), mkPair=a=>[a,{...a,z:-a.z}];
    const tryPlace=gen=>{ for(let k=0;k<60;k++){ const items=gen(); if(items&&fits(items)){ S.push(...items); return true; } } return false; };
    const genPlate=()=>{ const T=pick(tiers()); if(!T) return null; const t=rr(.07,.14)*U;
      return mkPair({kind:'functional',part:'plate',x:T.x+rr(-.3,.3)*T.length,y:T.y+rr(-.3,.3)*T.height,z:T.width/2+t/2,length:T.length*rr(.55,1.05),height:T.height*rr(.65,1.15),width:t}); };
    const genPod=()=>{ const T=pick(tiers()); if(!T) return null; const w=rr(.28,.55)*U;
      return mkPair({kind:'functional',part:'pod',x:T.x+rr(-.3,.3)*T.length,y:T.y+rr(-.3,.3)*T.height,z:T.width/2+w/2,length:Math.min(rr(.5,1)*U,T.length),height:Math.min(rr(.45,.95)*U,T.height*.9),width:w}); };
    const genK=()=>{ const T=pick(tiers()); if(!T) return null;
      if(r()<.55){ const w=Math.max(rr(.35,.65)*U,T.width*1.3), l=rr(.4,.8)*U;
        return [{kind:'functional',part:'intake',x:T.x+T.length/2+l/2,y:T.y+rr(-.3,.3)*T.height,z:0,length:l,height:Math.min(T.height*rr(.35,.8),.9*U),width:w}]; }
      const tip=pick([upper[upper.length-1],lower[lower.length-1]].filter(Boolean)), d=Math.sign(tip.y), h=rr(.3,.6)*U;
      return [{kind:'functional',part:'cap',x:tip.x+rr(-.15,.15)*tip.length,y:tip.y+d*(tip.height/2+h/2),z:0,length:tip.length*rr(.6,1),height:h,width:Math.max(rr(.35,.6)*U,tip.width*1.3)}]; };
    const gens={P:genPlate,Q:genPod,K:genK};
    for(const t of ['P','Q','K']) for(let i=0;i<cnt[t];i++) tryPlace(gens[t]);
    for(let g=0; S.length<Nf-antN && g<Nf*4; g++){
      const len=bodyL*rr(.4,.8), h=bodyH*rr(.35,.7), w=bodyW*rr(.5,.8), s={kind:'functional',part:'nose',_body:true,x:x+len/2,y:0,z:0,length:len,height:h,width:w};
      if(!anyIntersect(s,S)&&contactsAny(s,S)){ S.push(s); body.push(s); x+=len; }
    }
    if(antKind){
      const front=body.reduce((a,b)=>(b.x+b.length/2)>(a.x+a.length/2)?b:a), xf=front.x+front.length/2;
      const b0=worldBounds(S), L0a=b0.x1-b0.x0;
      const genAnt=()=>{
        const t=rr(.05,.1)*U, h=Math.min(t,front.height*.4), w=Math.min(t,front.width*.4);
        const len=Math.max(rr(.35,.75)*L0a, b0.x1-xf+.2*L0a)*(antKind==='asym'?rr(.8,1):1);
        const y=front.y+rr(-.3,.3)*front.height, side=r()<.5?-1:1;
        const mk=z=>({kind:'functional',part:'antenna',x:xf+len/2,y,z,length:len,height:h,width:w});
        if(antKind==='center') return [mk(0)];
        if(antKind==='pair'){ const zc=rr(.2,.38)*front.width; return [mk(zc),mk(-zc)]; }
        return [mk(side*rr(.15,.38)*front.width)];
      };
      if(!tryPlace(genAnt) && antKind==='pair'){ antKind='center'; tryPlace(genAnt); }
    }
    if(S.length!==Nf || !connectedSections(S)){
      S.length=0; let y=0;
      for(let i=0;i<Nf;i++){ const h=rr(1,1.8)*U, l=rr(.9,1.4)*U, w=rr(.3,.6)*U;
        S.push({kind:'functional',part:i?'upper':'body',_body:true,x:0,y:y+h/2,z:0,length:l,height:h,width:w}); y+=h; }
    }
    const core=()=>S.filter(q=>q.part!=='antenna');
    let bb=worldBounds(core()); const H=Math.max(1e-6,bb.y1-bb.y0), L0=Math.max(1e-6,bb.x1-bb.x0), W0=Math.max(1e-6,bb.z1-bb.z0);
    const kx=rr(lhLo,lhHi)*H/L0, tw=rr(whLo,whHi);
    const kz=(W0>whHi*H||W0<whLo*H)?Math.min(3,Math.max(.02,tw*H/W0)):1;
    S.forEach(q=>{ q.x*=kx; q.length*=kx; q.z*=kz; q.width*=kz; });
    bb=worldBounds(core()); const cx=(bb.x0+bb.x1)/2, cy=(bb.y0+bb.y1)/2, cz=(bb.z0+bb.z1)/2;
    S.forEach(q=>{ q.x-=cx; q.y-=cy; q.z-=cz; });
    return S.slice(0,Nf);
  }
  function generateCraft(size, N, seed, formulaType, cfg=CFG0){
    if(formulaType!==1 && formulaType!==2) return {ok:false, error:'UnsupportedFormulaType'};
    const r = mulberry32(hashSeed(seed)), U = spatialUnit(size, cfg);
    const Nf = Math.min(N, Math.max(1, Math.round(N * cfg.fRatio + 1e-9))), Nd = N - Nf;
    let functional = formulaType===2 ? planTornado(Nf, U, r, cfg) : planFunctional(Nf, U, r, cfg);
    if(functional.length !== Nf) return {ok:false, error:'functional count'};
    if(!connectedSections(functional)) return {ok:false, error:'functional hull not connected'};
    let dcfg=cfg, dopts=null;
    if(formulaType===2){
      const hb=worldBounds(functional.filter(s=>s.part!=='antenna')), bodies=functional.filter(s=>s._body);
      const rear=bodies.reduce((a,b)=>(b.x-b.length/2)<(a.x-a.length/2)?b:a, bodies[0]);
      const rx=rear.x-rear.length/2, k0=rx-(cfg.trailLen||2.4)*U-.25*U;
      dopts={x0:hb.x0, x1:hb.x1, keepout:{x:(k0+rx)/2, y:rear.y, z:rear.z, length:rx-k0, height:rear.height, width:rear.width}};
      dcfg=Object.assign({},cfg,{dL:[.35,.8], dW:[.25,.55], dH:[.3,.7]});
    }
    const all = placeDecorative(functional, Nd, U, r, dcfg, dopts);
    if(!all || all.length !== N) return {ok:false, error:'decor'};
    all.forEach((s,i)=>{ s.id = 'S'+String(i+1).padStart(2,'0'); });
    const bodyIds = formulaType===2 ? new Set(all.filter(s=>s._body).map(s=>s.id)) : null;
    all.forEach(s=>{ delete s._body; });
    if(!connectedSections(all)) return {ok:false, error:'not connected'};
    for(let i=0;i<all.length;i++) for(let j=i+1;j<all.length;j++) if(aabbIntersect(all[i], all[j])) return {ok:false, error:'intersect'};
    const thruster = placeThruster(all, U, r, cfg, bodyIds);
    if(!thruster) return {ok:false, error:'thruster'};
    return { ok:true, size, N, seed, formulaType, U, Nf, Nd, sections: all, thruster };
  }
  

  // ---- scaling to a class diameter, as the reference's makeSpec (ship frame: +Z nose, +Y up, X = -z of the generator) ----
  const cache = {};
  function makeSpec(formula, cls, N, seed) {
    const OD = STS.data.view.classes.od, base = hashSeed(seed);
    for (let a = 0; a < 80; a++) {
      const used = (base + a * 7919) >>> 0, R = generateCraft(3, N, used, formula);
      if (!R.ok) continue;
      const all = R.sections.concat([R.thruster]), bb = worldBounds(all);
      const k = OD[cls] / Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0, bb.z1 - bb.z0);          // uniform rescale to the class diameter
      const sc = q => { for (const key of ['x', 'y', 'z', 'length', 'height', 'width']) q[key] *= k; };
      R.sections.forEach(sc); sc(R.thruster);
      const b2 = worldBounds(R.sections.concat([R.thruster])), cx = (b2.x0 + b2.x1) / 2, cz = (b2.z0 + b2.z1) / 2, y0 = b2.y0;
      const box = q => ({ c: { x: -(q.z - cz), y: q.y - y0, z: q.x - cx }, h: { x: q.width / 2, y: q.height / 2, z: q.length / 2 } });
      const boxes = R.sections.map(box), thr = box(R.thruster); thr.trail = R.thruster.trail;
      const cy = (b2.y1 - b2.y0) / 2; let Rb = 0;
      const lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity };
      for (const b of boxes.concat([thr])) for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
        const p = { x: b.c.x + sx * b.h.x, y: b.c.y + sy * b.h.y, z: b.c.z + sz * b.h.z };
        Rb = Math.max(Rb, Math.hypot(p.x, p.y - cy, p.z));
        for (const o of ['x', 'y', 'z']) { lo[o] = Math.min(lo[o], p[o]); hi[o] = Math.max(hi[o], p[o]); }
      }
      return { boxes, thr, cy, radius: Rb, length: hi.z - lo.z, width: hi.x - lo.x, height: hi.y - lo.y, diameter: OD[cls], seedUsed: used, attempts: a + 1 };
    }
    return null;
  }

  /** Model of a hull (cached). Hull data: model { formula 1|2, cls 0..4, N cuboids, seed }. */
  function shipSpec(hullId) {
    if (cache[hullId]) return cache[hullId];
    const m = STS.data.hulls[hullId].model, spec = makeSpec(m.formula, m.cls, m.N, m.seed);
    if (!spec) throw new Error('Could not generate a model for ' + hullId);
    return (cache[hullId] = Object.assign({ id: hullId, formula: m.formula, cls: m.cls, className: STS.data.view.classes.names[m.cls], N: m.N }, spec));
  }

  STS.shipModel = { shipSpec, makeSpec, generateCraft, worldBounds, hashSeed };
})(typeof globalThis !== 'undefined' ? globalThis : window);
