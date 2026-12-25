// 笔墨：山和棋子怎么一笔一笔画出来（从定稿的样稿「一座山」里搬来，样稿见 docs/设计稿/重置/20-一角.html）。
// 网站里在后台线程跑（src/ink/worker.ts）；棋子的墨滴和备用图由 scripts/ink/paint.mjs 预先画。
// o.knots 给出山脊除了五颗子以外经过的点（o.unit 是山的一个尺度单位，o.deep 是山脚有多深）。
// o.vary 换一次运笔（0 是定稿那一张），o.hairs 是山上细皴的疏密。
const TAU=6.28318530718,clamp=(v,a,b)=>v<a?a:v>b?b:v,mix=(a,b,t)=>a+(b-a)*t,ss=(a,b,x)=>{x=clamp((x-a)/(b-a),0,1);return x*x*(3-2*x)};
const rng=s=>()=>{s=(s+0x6D2B79F5)|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const h2=(x,y)=>{let n=Math.imul(x,374761393)+Math.imul(y,668265263)|0;n=Math.imul(n^n>>>13,1274126177);return((n^n>>>16)>>>0)/4294967296};
function vn(x,y){const i=Math.floor(x),j=Math.floor(y);let u=x-i,v=y-j;u=u*u*u*(u*(u*6-15)+10);v=v*v*v*(v*(v*6-15)+10);
 const a=h2(i,j),b=h2(i+1,j),c=h2(i,j+1),d=h2(i+1,j+1);return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v}
function fbm(x,y,o){let s=0,a=.5,n=0;for(let i=0;i<o;i++){s+=a*vn(x,y);n+=a;const t=x*1.62-y*1.18+17.3;y=x*1.18+y*1.62+9.1;x=t;a*=.5}return s/n}
// 一张墨面：D 是墨的光学厚度。坐标用网页像素，q 是放大倍数
function Sheet(w,h,q){const W=Math.round(w*q),H=Math.round(h*q);return{W,H,q,D:new Float32Array(W*H)}}
const MAX=3.4;
// 纸面起伏：笔干的时候只碰得到高处，飞白从这里来
const tooth=(x,y)=>vn(x*.42,y*.42);
function dab(S,x,y,r,d){const{W,H,D}=S,x0=Math.max(0,Math.floor(x-r-1)),x1=Math.min(W-1,Math.ceil(x+r+1)),y0=Math.max(0,Math.floor(y-r-1)),y1=Math.min(H-1,Math.ceil(y+r+1));
 for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++){const X=i-x,Y=j-y,e=r+.5-Math.sqrt(X*X+Y*Y);if(e<=0)continue;const k=j*W+i;D[k]+=(e<1?e:1)*d*(1-D[k]/MAX)}}
// 干到什么程度，这根毛在这里还碰不碰得到纸：断续是顺着笔走的，不是撒点
const touch=(dry,along,id,x,y)=>dry<=0?1:ss(dry-.16,dry+.1,.62*vn(along*.075,id*7.3)+.38*tooth(x,y));
function hair(S,x0,y0,x1,y1,cx,cy,w0,w1,d0,d1,dry,id){const q=S.q;x0*=q;y0*=q;x1*=q;y1*=q;cx*=q;cy*=q;const L=Math.hypot(x1-x0,y1-y0)+.01,n=Math.ceil(L/.85);
 for(let i=0;i<=n;i++){const t=i/n,u=1-t,w=mix(w0,w1,t)*q*.5*Math.min(1,.45+t*6),x=u*u*x0+2*u*t*cx+t*t*x1,y=u*u*y0+2*u*t*cy+t*t*y1;const g=touch(dry+t*.18,i,id||0,x,y);if(g>.02)dab(S,x,y,Math.max(.3,w),mix(d0,d1,t)*Math.min(1,w/.5)*g)}}
function brush(S,pts,o){const R=rng(o.seed||1),q=S.q,w=o.w*q;let seg=[],T=0;for(let i=1;i<pts.length;i++){const l=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1])*q+.001;seg.push(l);T+=l}
 const n=Math.max(3,Math.round(w*(o.den||1.1))),pf=1.1*Math.min(1,.55/(o.den||1.1)*1.3);
 for(let k=0;k<n;k++){const s=clamp((k+R())/n*2-1,-1,1),ink=(o.load||1)*(.5+R()*.95),bd=.4+R()*.95,ph=R()*99,br=(.45+R()*.45)*Math.max(1,w/n);let acc=0;
  for(let i=1;i<pts.length;i++){const[xa,ya,pa]=pts[i-1],[xb,yb,pb]=pts[i],l=seg[i-1],m=Math.max(1,Math.ceil(l/Math.max(.9,br*.7))),tx=(xb-xa)*q/l,ty=(yb-ya)*q/l,dn=(l/m)/Math.max(.9,br*.7);
   for(let j=0;j<m;j++){const t=j/m,pr=mix(pa,pb,t);acc+=l/m;const f=acc/T;if(Math.abs(s)>.2+pr*1.1+(vn(acc*.03,ph)-.5)*.35)continue;const left=ink-f*(o.use||.6);if(left<=0)continue;
    const off=s*w*.5*Math.min(1.15,pr+.08)+(vn(acc*.016+ph,3)-.5)*br*2.4,x=(xa+(xb-xa)*t)*q-ty*off,y=(ya+(yb-ya)*t)*q+tx*off,g=touch(clamp((o.dry||0)+(.4-left)*1.1,0,.9),acc,ph,x,y);
    if(g>.02)dab(S,x,y,br,o.d*bd*(.5+.5*pr)*.5*dn*g*ss(0,.03,f+.012)*(o.end?Math.pow(1-f,o.end):1))}}}}
// 水先走，墨随水，干湿交界处积墨（MoXi 的简化）
function wet(W,H,w,p,steps,o={}){const f=new Float32Array(W*H),w2=new Float32Array(W*H),p2=new Float32Array(W*H),K=new Float32Array(W*H),sd=o.seed||0,rate=o.rate||.22,ev=o.ev||.012,stop=o.stop||.05,fix=o.fix||.03;
 for(let y=0;y<H;y++)for(let x=0;x<W;x++)K[y*W+x]=.25+.75*fbm(x*.16+sd,y*.16,2)*(.6+.8*h2(x+sd,y));
 for(let s=0;s<steps;s++){w2.set(w);p2.set(p);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x;
   for(let e=0;e<2;e++){if(e?y===H-1:x===W-1)continue;const j=e?i+W:i+1;let a=i,b=j,d=w[i]-w[j];if(d<0){a=j;b=i;d=-d}if(d===0)continue;
    if(w[b]<.004&&w[a]<stop/K[b])continue;const fl=d*rate*Math.min(K[a],K[b]);w2[a]-=fl;w2[b]+=fl;const m=p[a]*Math.min(1,fl/w[a]);p2[a]-=m;p2[b]+=m}}
  for(let i=0;i<W*H;i++){const v=w2[i];w[i]=Math.max(0,v-ev);if(p2[i]>0){const g=v<.03?.5:fix+.06*(1-Math.min(1,v));f[i]+=p2[i]*g;p[i]=p2[i]*(1-g)}else p[i]=0}}
 for(let i=0;i<W*H;i++)f[i]+=p[i];return f}
function up(S,f,w,h,g){const{W,H,D}=S;for(let y=0;y<H;y++){const v=Math.min(h-1.001,y*h/H),j=v|0,b=v-j;for(let x=0;x<W;x++){const u=Math.min(w-1.001,x*w/W),i=u|0,a=u-i,k=j*w+i;
 const s=(f[k]*(1-a)+f[k+1]*a)*(1-b)+(f[k+w]*(1-a)+f[k+w+1]*a)*b;const n=y*W+x;D[n]+=s*g*(1-D[n]/MAX)}}}
// 皴擦：笔肚子半干，侧着拖过去，只有纸的高处吃到墨；越拖越干
function rub(S,p,o){const q=S.q,sd=o.seed*7.13,w=o.w*q,n=48,P=[];for(let i=0;i<=n;i++){const t=i/n,u=1-t;P.push([(u*u*p[0]+2*u*t*p[2]+t*t*p[4])*q,(u*u*p[1]+2*u*t*p[3]+t*t*p[5])*q])}
 let acc=0;for(let i=0;i<n;i++){const[xa,ya]=P[i],[xb,yb]=P[i+1],l=Math.hypot(xb-xa,yb-ya),tx=(xb-xa)/l,ty=(yb-ya)/l,m=Math.max(1,Math.ceil(l/.8));
  for(let j=0;j<m;j++){const f=(i+j/m)/n,x=xa+(xb-xa)*j/m,y=ya+(yb-ya)*j/m,ww=w*(.55+.45*Math.sin(Math.min(1,f*3+.25)*1.57))*(1-.35*f)*(.8+.4*vn(acc*.02+sd,1)),c=Math.ceil(ww/.8);acc+=l/m;
   for(let k=0;k<=c;k++){const v=k/c*2-1,ac=v*ww*.5,X=x-ty*ac+(vn(acc*.012/q,ac*.02/q+sd)-.5)*5*q,Y=y+tx*ac,st=.3*vn(ac*.42+sd,acc*.006)+.2*vn(ac*.1/q+sd,acc*.004)+.24*fbm(acc*.03/q,ac*.1/q+sd,2)+.26*(.5*vn(X*.6,Y*.6)+.5*vn(X*.27,Y*.27));
    const th=o.dry+f*f*.42+Math.pow(Math.abs(v),3)*.3+(f<.05?(.05-f)*4:0),g=ss(th-.05,th+.24,st);if(g>.01)dab(S,X,Y,.62,o.d*g*(.55+.9*vn(ac*.2+sd*2,acc*.01))*.42*(1-.4*f))}}}}
const out=S=>S;

/* 棋子：黑白同一支笔、同一个轮廓、同一种毛边。full 是一滴墨洇满，ring 是墨被清水推到边上、中间留白。
   返回每颗的墨色 tone（0–1）和实不实 body（1 是盖得住棋线）；子的直径占一格图的 63% */
function stone(n,v,ring){const u=n/144,c=n/2,R=n*.315*1.03,tone=new Float32Array(n*n),body=new Float32Array(n*n);
 const around=(a,f,o)=>fbm(Math.cos(a)*f+v*9,Math.sin(a)*f+4,o);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){const X=x+.5-c,Y=y+.5-c,a=Math.atan2(Y,X),i=y*n+x;
  const s=(R*(1+(fbm(Math.cos(a)*1.1+v*7,Math.sin(a)*1.1+3,2)-.5)*.09)-Math.hypot(X,Y))/u,core=ss(-1.4,2.2,s),px=x/u,py=y/u;
  const gr=fbm(px*.055+v*5,py*.055,4)-.5,fw=1.2+7*Math.pow(around(a,3.2,4),2.2),fringe=s<1?.62*Math.exp(Math.min(0,s-1)/fw)*(.7+.6*h2(px,py)):0;
  let d;if(ring){// 一圈墨：转着走，有粗有细，里口慢慢淡掉
   const w=2.4+4.2*Math.pow(around(a+2,.9,2),1.6)+gr*1.6,k=.7+.7*around(a+1,1.7,3);d=1.6*k*Math.exp(-Math.pow(Math.max(0,s-1)/w,1.35))+.045*Math.exp(-Math.max(0,s)/12)}
  else d=2.8+gr*1.6+.75*Math.exp(-Math.pow((s-4)/4.5,2));
  tone[i]=1-Math.exp(-(core*d+fringe*(1-core)));body[i]=Math.max(core,tone[i])}
 return{tone,body}}

/* 山：山脊从五颗子底下穿过去 */
function hill(w,h,q,five,seed,o={}){const S=Sheet(w,h,q),{W,H,D}=S,R=rng(seed||7),V=o.vary||0,Yr=new Float32Array(W+2);
 let K=five.map(p=>[p[0]*q,p[1]*q]).sort((a,b)=>a[0]-b[0]||b[1]-a[1]);const Z=K[K.length-1],span=o.knots?o.unit*q*4:Math.max(Math.abs(Z[0]-K[0][0]),Math.abs(Z[1]-K[0][1]));
 if(!o.knots&&Z[0]-K[0][0]<4)K=K.map((p,i)=>[p[0]+(i-2)*span*.02,p[1]]);
 const u=span/4,rise=K[0][1]-Z[1],kn=[];// 左右两条尾巴
 const L=K[0],E=Z;
 if(o.knots)kn.push(...K,...o.knots.map(p=>[p[0]*q,p[1]*q]));
 else if(rise>=-2){kn.push([-9*u,L[1]+3.1*u],[L[0]-5.2*u,L[1]+2.35*u],[L[0]-3*u,L[1]+1.75*u],[L[0]-1.5*u,L[1]+1.15*u],[L[0]-.55*u,L[1]+.45*u]);kn.push(...K);const s=rise>2?1:.6;kn.push([E[0]+.55*u,E[1]-.42*u*s],[E[0]+1.05*u,E[1]-.6*u*s],[E[0]+1.7*u,E[1]-.12*u],[E[0]+2.5*u,E[1]+.5*u],[E[0]+3.6*u,E[1]+.75*u],[E[0]+5*u,E[1]+1.6*u],[E[0]+9*u,E[1]+2.8*u],[E[0]+30*u,E[1]+3.4*u])}
 else{kn.push([-9*u,L[1]+2.4*u],[L[0]-5*u,L[1]+1.5*u],[L[0]-3.4*u,L[1]+.75*u],[L[0]-2.4*u,L[1]+.5*u],[L[0]-1.6*u,L[1]-.12*u],[L[0]-1*u,L[1]-.6*u],[L[0]-.5*u,L[1]-.42*u]);kn.push(...K);kn.push([E[0]+.6*u,E[1]+.5*u],[E[0]+1.6*u,E[1]+1.2*u],[E[0]+3.2*u,E[1]+1.8*u],[E[0]+6*u,E[1]+2.5*u],[E[0]+30*u,E[1]+3.3*u])}
 if(V&&!o.knots){const r=rng(V*7919+1),sl=o.bold?.75+r()*.45:.62+r()*.8,sr=o.bold?.7+r()*.3:.62+r()*.8;for(const p of kn)if(!K.includes(p)){const e=p[0]<L[0]?L:E;p[1]=e[1]+(p[1]-e[1])*(p[0]<L[0]?sl:sr)*(.9+r()*.2)}}
 kn.sort((a,b)=>a[0]-b[0]);let c=0;
 for(let x=0;x<=W;x++){while(c<kn.length-2&&kn[c+1][0]<x)c++;const a=kn[c],b=kn[c+1],t=clamp((x-a[0])/(b[0]-a[0]||1),0,1);let y=mix(a[1],b[1],t);
  let near=1e9;for(const p of K)near=Math.min(near,Math.abs(x-p[0]));const j=Math.min(1,near/(u*.5));y+=(fbm(x/u*1.7+3,2.2+V*3.7,5)-.5)*u*(o.rough||.55)*j;Yr[x]=y}
 // 斧劈：侧锋从脊上往下带，一笔一笔叠出来；先淡后浓，墨走完就露白
 const top=x=>Yr[clamp(Math.round(x),0,W-1)],sl=x=>(top(x+u*.35)-top(x-u*.35))/(u*.7),base=Math.max(L[1],E[1])+u*(o.deep||3.2),U=u/q,hi=E[1]<L[1]?E:L;
 const fdOf=x=>mix(ss(0,1,(x-(L[0]-6.2*u))/(4.4*u)),1,x>L[0]?1:0)*(1-.72*ss(base-u*2.9,base-u*.8,Yr[x]));
 const G=new Float32Array(W);for(let x=0;x<W;x++)G[x]=clamp(sl(x),-1.2,1.2);{const g2=G.slice(),r=u*.8|0;for(let x=0;x<W;x++){let a=0,n=0;for(let i=-r;i<=r;i+=4){const k=x+i;if(k>=0&&k<W){a+=g2[k];n++}}G[x]=a/n}}
 const sc=Math.max(1,Math.round(q*1.4)),lw=Math.ceil(W/sc),lh=Math.ceil(H/sc),wa=new Float32Array(lw*lh),pi=new Float32Array(lw*lh);
 for(let lx=0;lx<lw;lx++){const x=Math.min(W-1,lx*sc),fd=fdOf(x);for(let ly=0;ly<lh;ly++){const dp=(ly*sc-Yr[x])/u;if(dp<-.07||dp>5)continue;
  const fx=x/u+G[x]*dp*.62+(vn(x/u*.7+5,dp*.8)-.5)*Math.min(.55,Math.max(0,dp)*.5),n1=fbm(fx*.95+3.3,dp*.22+1+V*5.3,3),n2=fbm(fx*2.6+9,dp*.5+V*2.9,3),fo=ss(.38,.62,n1),fi=ss(.36,.66,n2);
  const da=Math.max(0,dp);let d=.95*Math.exp(-da/.11)*(.3+.9*fi)+.95*Math.exp(-da/.55)*(.12+1.05*fo)*(.5+.6*fi)+.48*Math.exp(-da/1.7)*(.06+1.1*fo)*(.4+.8*fi);d*=(1-ss(1.7,3.8,dp+(n1-.5)*2.4))*fd*(o.bold?1.35:1);if(o.thin)d*=mix(o.thin,1,ss(L[0]-u*.5,L[0]+u*2.5,x));if(o.floor)d*=1-ss(o.floor[0]*q,o.floor[1]*q,ly*sc);
  const i=ly*lw+lx;pi[i]=d;wa[i]=.35+d*.8}}
 const fold=(x,dp,g)=>{const fx=x/u+g*dp*.62+(vn(x/u*.7+5,dp*.8)-.5)*Math.min(.55,dp*.5);return ss(.38,.66,fbm(fx*.95+3.3,dp*.22+1+V*5.3,3))*.65+ss(.36,.68,fbm(fx*2.6+9,dp*.5+V*2.9,3))*.35},nn=W/u;
 const ws=Math.min(o.bold?1.5:1,U/62);for(let i=0;i<nn*(o.bold?0:o.hairs||240)*Math.min(1,ws);i++){const x=R()*W,xi=x|0,g=G[xi],fd=fdOf(xi),dp=.03+Math.pow(R(),1.7)*1.7,sh=fold(x,dp,g);if(fd<.05||sh*fd<R()*.85+.1)continue;
  const l=u*(.1+R()*.34)*(.6+dp*.4),x0=x,y0=Yr[xi]+dp*u,k=-g*.62+(R()-.5)*.22,x1=x0+k*l,y1=y0+l,bw=(R()-.5)*l*.22,wt=R();
  hair(S,x0/q,y0/q,x1/q,y1/q,((x0+x1)/2+bw)/q,(y0+y1)/2/q,(.7+wt*wt*3.4)*ws,.35,(.1+.5*R()*R())*sh*Math.exp(-dp*.45)*(wt>.7?.5:1),.02,.12+R()*.3,i)}
  // 脊下几大笔：湿的先落，跟着一起化；干的最后擦
 const bones=wetOnes=>{for(const[a,dp,len,wd,dk,dry,tilt]of o.rubs||[]){if((dry<.3)!=!!wetOnes)continue;const x=a*u+L[0],xi=clamp(x|0,0,W-1),y=Yr[xi]+dp*u,l=len*u,k=-G[xi]*.6+(tilt||0);
  rub(S,[x/q,y/q,(x+k*l*.35+u*.06)/q,(y+l*.5)/q,(x+k*l)/q,(y+l)/q],{w:wd*U,d:dk,dry,seed:a*3+dp+9+V*1.7})}
  for(let x=0;x<W;x++)for(let y=0;y<Math.min(H,Yr[x]+2*q);y++)D[y*W+x]*=ss(-1.6*q,.9*q,y-Yr[x]+(vn(x*.13,y*.13)-.5)*2*q)};bones(1);
 // 趁湿和淡墨一起化开，留一点笔痕
 for(let y=0;y<lh;y++)for(let x=0;x<lw;x++){let s=0,n=0;for(let j=0;j<sc;j++)for(let i=0;i<sc;i++){const X=x*sc+i,Y=y*sc+j;if(X<W&&Y<H){s+=D[Y*W+X];n++}}const i=y*lw+x;s/=n||1;pi[i]+=s*.9;wa[i]+=s*.4}
 for(let i=0;i<W*H;i++)D[i]*=o.bold?.42:.5*ws;
 up(S,wet(lw,lh,wa,pi,30,{seed:2,rate:.22,ev:.016,stop:.09,fix:.035}),lw,lh,1.3);
 for(let x=0;x<W;x++)for(let y=0;y<Math.min(H,Yr[x]+2*q);y++)D[y*W+x]*=ss(-1.6*q,.9*q,y-Yr[x]+(vn(x*.13,y*.13)-.5)*2*q);
 bones(0);
 // 山脊：中锋一笔，提按、断续
 let pts=[],si=1;for(let x=0;x<W;x+=Math.max(3,Math.round((o.bold?6:3)*q))){const pr=fbm(x/u*1.3+40,1+V*4.1,3),fade=fdOf(x);if(pr*fade<.27){if(pts.length>4)brush(S,pts,{w:u/q*(o.bold?.09:.06),d:o.bold?1.5:.9,den:o.bold?1.7:1.1,load:1.05,use:.7,dry:.12,seed:70+si++});pts=[];continue}pts.push([x/q,Yr[x]/q+.6,clamp((pr-.2)*2.1,.15,1.15)*fade])}
 if(pts.length>4)brush(S,pts,{w:u/q*(o.bold?.09:.06),d:o.bold?1.5:.9,den:o.bold?1.7:1.1,load:1.05,use:.7,dry:.12,seed:99});
 S.Y=Yr;return out(S)}
export { fbm, stone, hill, brush, Sheet as sheet };
