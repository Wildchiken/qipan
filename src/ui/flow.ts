// 整站背后那一层会流的水墨：一张铺满屏幕的画布，底下实时算水往哪里走（低分辨率的流体），
// 山和落子的墨在同一片水里。它不接手指和鼠标，也不压在字和棋上。没人碰、墨也散了就停下来，不耗电。
//
// 三张状态图：
//   流 V：xy 是水速，zw 是画被带偏了多少（山照着它变形，再慢慢回到原位）
//   墨 K：r 是还湿着会走的墨，g 是渗进纸里的淡痕，b 是清水（把墨冲淡，白子就是一滴清水）
//   压 P：保证水不会凭空堆在一处
// 纸色和墨色取自 CSS 变量 --paper、--flow-ink，水性在 WATER 里：以后做皮肤，换这几样就行。

import type { Painting } from '../ink/scene.ts';

/** 水性：数字越大，停得越快（每秒衰减） */
const WATER = { drag: 3.2, heal: 2.4, dry: 2.6, soak: 0.6, stain: 2.4, rinse: 2.6 };
/** 最后一次触碰以后，水再走几秒 */
const REST = 2600;
const SPLATS = 14;

const VERT = `#version 300 es
in vec2 a;out vec2 v;uniform float flip;void main(){v=vec2(a.x,mix(a.y,1.-a.y,flip));gl_Position=vec4(a*2.-1.,0.,1.);}`;
const HEAD = `#version 300 es
precision highp float;in vec2 v;out vec4 o;uniform vec2 asp;uniform float dt,ease;uniform sampler2D V,K,P,N;`;
// 每一滴可以是一小段（seg 是从起点到终点）：划得再快，墨也是一笔连着的
const SPLAT = `uniform vec4 at[${SPLATS}],val[${SPLATS}];uniform vec2 seg[${SPLATS}];uniform int n;
vec2 near(int i){vec2 s=seg[i]*asp,d=(v-at[i].xy)*asp;return d+s*clamp(-dot(d,s)/max(dot(s,s),1e-9),0.,1.);}`;

const SHADERS = {
  move: `${HEAD}${SPLAT}uniform vec2 loss;void main(){vec4 s=texture(V,v);vec4 q=texture(V,v-dt*s.xy/asp);
q.xy*=exp(-dt*loss.x);
for(int i=0;i<n;i++){vec2 d=near(i);q.xy+=val[i].xy*exp(-dot(d,d)/(at[i].z*at[i].z*4.));}
float l=length(q.xy);if(l>1.6)q.xy*=1.6/l;
q.zw=(q.zw+q.xy*dt)*exp(-dt*loss.y)*ease;float m=length(q.zw);if(m>.042)q.zw*=.042/m;o=q;}`,
  // 每滴水落下的地方是一个泉眼，水从那里往外涌
  spread: `${HEAD}uniform vec4 src[8];uniform vec2 px;void main(){
float d=.5*(texture(V,v+vec2(px.x,0.)).x-texture(V,v-vec2(px.x,0.)).x+texture(V,v+vec2(0.,px.y)).y-texture(V,v-vec2(0.,px.y)).y);
for(int i=0;i<8;i++){vec2 e=(v-src[i].xy)*asp;d-=src[i].w*exp(-dot(e,e)/(src[i].z*src[i].z));}
vec2 b=step(vec2(1.5)*px,v)*step(v,1.-1.5*px);o=vec4(d*b.x*b.y,0.,0.,1.);}`,
  press: `${HEAD}uniform sampler2D D;uniform vec2 px;void main(){
o=vec4((texture(P,v+vec2(px.x,0.)).x+texture(P,v-vec2(px.x,0.)).x+texture(P,v+vec2(0.,px.y)).x+texture(P,v-vec2(0.,px.y)).x-texture(D,v).x)*.25,0.,0.,1.);}`,
  settle: `${HEAD}uniform vec2 px;void main(){vec4 q=texture(V,v);
q.xy-=.5*vec2(texture(P,v+vec2(px.x,0.)).x-texture(P,v-vec2(px.x,0.)).x,texture(P,v+vec2(0.,px.y)).x-texture(P,v-vec2(0.,px.y)).x);o=q;}`,
  // 纸有纤维：有的地方水走得快，有的地方走不动，墨边才会长出毛和岔
  ink: `${HEAD}${SPLAT}uniform vec2 px,rate2;uniform vec3 rate;void main(){
vec2 f=texture(N,v*asp*3.1).rg;vec2 c=v-dt*texture(V,v).xy/asp*(.25+1.6*f.r*f.r*2.);
vec4 k=texture(K,c);vec4 m=(texture(K,c+vec2(px.x,0.))+texture(K,c-vec2(px.x,0.))+texture(K,c+vec2(0.,px.y))+texture(K,c-vec2(0.,px.y)))*.25;
k.rb=mix(k.rb,m.rb,.05+.1*f.g);
float s=k.r*(1.-exp(-dt*rate.y));k.r=(k.r-s)*exp(-dt*rate.x);k.g=(k.g+s*.3)*exp(-dt*rate.z);k.b*=exp(-dt*rate2.x);
for(int i=0;i<n;i++){vec2 d=near(i);float a=length(d)*(.72+.56*texture(N,v*asp*5.3+(dot(seg[i],seg[i])>0.?vec2(0.):at[i].xy*7.)).r);
float w=smoothstep(at[i].z*1.25,at[i].z*.55,a);
k.r=max(k.r+val[i].z*w*(at[i].w>0.?1.:0.),0.);
float ring=exp(-pow((a-at[i].z*1.15)/(at[i].z*.42),2.));k.r+=val[i].w*ring*.42;k.rg*=1.-min(1.,val[i].w)*w;k.b=max(k.b,min(1.,val[i].w)*w);}
k.rgb=min(k.rgb,vec3(2.4,.5,1.))*ease;o=vec4(k.rgb,1.);}`,
  show: `${HEAD}uniform sampler2D A,Aw,B,Bw;uniform vec4 ra,rb;uniform vec4 alpha;uniform vec3 paper,tint;uniform vec2 size;uniform float time,life;
float pic(sampler2D t,sampler2D w,vec4 r,vec2 at,float p){vec2 q=(at-r.xy)/r.zw;vec2 e=step(vec2(0.),q)*step(q,vec2(1.));if(e.x*e.y<.5)return 0.;
float s=texture(t,q).r;float a=texture(w,q).r+.12*(1.-s);float k=smoothstep(a,a+.36,p);return 3.4*s*s*k*(1.+.5*k*(1.-k));}
void main(){vec2 at=v*size;vec4 f=texture(V,v);vec2 g=texture(N,v*asp*4.7).rg;vec4 k=texture(K,v+(g-.5)*.007/asp);
vec2 off=f.zw*size.y/(1.+length(f.zw)/.024);float d=0.;
if(alpha.x>.002){float low=clamp((at.y-ra.y)/ra.w,0.,1.);vec2 dr=(texture(N,v*asp*.32+vec2(time*.009,time*.006)).rg-.5)*life*8.*low;
float m=pic(A,Aw,ra,at-off+dr,alpha.y);float mist=smoothstep(.44,.72,texture(N,v*asp*.21+vec2(-time*.014,time*.002)).r);
m*=1.-life*mist*(.25+.6*low);d+=m*alpha.x;}
if(alpha.z>.002)d+=pic(B,Bw,rb,at-off*.45,alpha.w)*alpha.z;
float w=k.r*(.62+.76*g.g)+k.g*(.8+.4*g.r);d=d*(1.-.8*min(1.,k.b))+w;
vec3 T=exp(-d*vec3(1.05,1.,.965));vec3 c=mix(tint,paper,T);
c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.*step(.004,d);o=vec4(c,1.);}`,
};

type Name = keyof typeof SHADERS;
interface Prog {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}
interface Buf {
  f: WebGLFramebuffer;
  t: WebGLTexture;
  w: number;
  h: number;
}
interface Splat {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  ink: number;
  water: number;
  /** 从哪里划过来（相对这一滴） */
  dx?: number;
  dy?: number;
}
/** 一张山：画、摆在哪、多浓、洇到哪一步 */
class Slot {
  art: Painting | null = null;
  ink: WebGLTexture | null = null;
  when: WebGLTexture | null = null;
  alpha = 0;
  goal = 0;
  bloom = 1.5;
  from = 0;
  ms = 0;
  constructor(readonly el: HTMLElement) {}
}

const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** 纸的纤维：四边能接上的噪声，r 粗 g 细 */
function fibre(): Uint8Array {
  const S = 256;
  const out = new Uint8Array(S * S * 4);
  const layer = (cells: number, seed: number) => {
    const g = new Float32Array(cells * cells);
    let s = seed;
    for (let i = 0; i < g.length; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) | 0;
      g[i] = (s >>> 8) / 16777216;
    }
    return (x: number, y: number) => {
      const fx = (x / S) * cells;
      const fy = (y / S) * cells;
      const i = Math.floor(fx);
      const j = Math.floor(fy);
      let u = fx - i;
      let w = fy - j;
      u = u * u * (3 - 2 * u);
      w = w * w * (3 - 2 * w);
      const at = (a: number, b: number) => g[(b % cells) * cells + (a % cells)];
      return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - w) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * w;
    };
  };
  const sum = (sizes: number[], seed: number) => {
    const ls = sizes.map((c, i) => layer(c, seed + i * 977));
    return (x: number, y: number) => {
      let a = 0.5;
      let v = 0;
      let n = 0;
      for (const l of ls) {
        v += l(x, y) * a;
        n += a;
        a *= 0.55;
      }
      return v / n;
    };
  };
  const big = sum([8, 16, 32, 64], 11);
  const fine = sum([32, 64, 128], 57);
  const punch = (n: number) => Math.max(0, Math.min(255, ((n - 0.5) * 1.7 + 0.5) * 255));
  for (let y = 0, i = 0; y < S; y++)
    for (let x = 0; x < S; x++, i += 4) {
      out[i] = punch(big(x, y));
      out[i + 1] = punch(fine(x, y));
      out[i + 3] = 255;
    }
  return out;
}

class Flow {
  readonly home: Slot;
  readonly end: Slot;
  private gl: WebGL2RenderingContext | null = null;
  private prog = {} as Record<Name, Prog>;
  private vel: [Buf, Buf] | null = null;
  private dye: [Buf, Buf] | null = null;
  private prs: [Buf, Buf] | null = null;
  private div: Buf | null = null;
  private noise: WebGLTexture | null = null;
  private blank: WebGLTexture | null = null;
  private W = 1;
  private H = 1;
  private sharp = 2;
  private raf = 0;
  private last = 0;
  private hot = 0;
  private lively = 0;
  private drift = 0;
  private clock = Math.random() * 900;
  private skip = false;
  private slow = 0;
  private paper = [1, 1, 1];
  private tint = [0, 0, 0];
  private queue: Splat[] = [];
  private springs: { x: number; y: number; r: number; k: number; at: number; ms: number }[] = [];
  /** 首页：没人碰时山里的雾也慢慢走 */
  ambient = false;

  constructor(
    private el: HTMLCanvasElement,
    home: HTMLElement,
    end: HTMLElement,
  ) {
    this.home = new Slot(home);
    this.end = new Slot(end);
    if (!this.open()) return;
    addEventListener('resize', () => this.resize());
    new MutationObserver(() => this.look()).observe(document.documentElement, { attributeFilter: ['data-theme'] });
    document.addEventListener('visibilitychange', () => {
      this.last = 0;
      this.wake();
    });
  }

  /** 在画布上开工。显卡用不了就不流，山直接放上去：无论如何山都在 */
  private open(): boolean {
    const { el } = this;
    const gl = el.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    this.gl = gl && !gl.isContextLost() ? gl : null;
    if (!this.gl || !this.ready()) {
      this.gl = null;
      el.parentElement?.classList.add('flat');
      el.remove();
      for (const s of [this.home, this.end]) if (s.art) flat(s.el, s.art);
      return false;
    }
    // 手机切到后台再回来、电脑睡醒、网页开得太多，显卡里的东西都可能被系统收走。
    // 先等它还回来；不还就换一张新画布重来，不能让山从此不见
    let wait = 0;
    el.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      wait = window.setTimeout(() => {
        if (this.el !== el || !this.gl?.isContextLost()) return;
        this.el = el.cloneNode() as HTMLCanvasElement;
        el.replaceWith(this.el);
        this.vel = this.dye = this.prs = this.div = null;
        this.open();
      }, 500);
    });
    el.addEventListener('webglcontextrestored', () => {
      clearTimeout(wait);
      if (this.el !== el) return;
      this.ready();
    });
    return true;
  }

  /** 把要用的都送进显卡。显卡收走又还回来时也从头来一遍，连扩展都要重新要 */
  private ready(): boolean {
    const gl = this.gl!;
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return false;
    if (!this.build()) return false;
    for (const s of [this.home, this.end]) {
      s.ink = s.when = null;
      if (s.art) this.upload(s, s.art);
    }
    this.look();
    this.resize();
    return true;
  }

  get alive(): boolean {
    return !!this.gl && performance.now() > this.tired && !calm.matches;
  }

  // ---------- 山 ----------

  /** 提前把画送进显卡（头一次要顿一下），先不露出来 */
  load(s: Slot, art: Painting): void {
    s.art = art;
    s.bloom = 0;
    s.ms = 0;
    if (this.gl) this.upload(s, art);
  }

  /** 换一座山：旧的先拿走，新的没画好之前这里就是空的 */
  clear(s: Slot): void {
    s.art = null;
    s.ms = 0;
    if (this.gl) {
      this.gl.deleteTexture(s.ink);
      this.gl.deleteTexture(s.when);
      s.ink = s.when = null;
      this.wake();
    } else s.el.replaceChildren();
  }

  /** ms 为 0 就直接是画完的样子 */
  bloom(s: Slot, art: Painting, ms: number, wait = 0): void {
    if (s.art !== art) this.load(s, art);
    if (!this.gl) {
      setTimeout(() => s.art === art && flat(s.el, art), wait);
      return;
    }
    s.bloom = ms ? 0 : 1.5;
    s.ms = ms;
    s.from = performance.now() + wait;
    this.wake();
  }

  /** 山长到几成：手指沿着山脊走时跟着手走（0 到 1） */
  grow(s: Slot, k: number): void {
    s.ms = 0;
    s.bloom = 1.5 * k;
    this.wake();
  }

  fade(s: Slot, to: number, now = false): void {
    s.goal = to;
    if (now || calm.matches) s.alpha = to;
    this.wake();
  }

  // ---------- 水和墨（坐标都是屏幕像素） ----------

  // 墨只跟着子走，不出这一格，一秒多就收干净：它是落子的手感，不能挡着看棋

  /** 落黑子：一团墨落下去，往外渗一点 */
  drop(x: number, y: number, d: number): void {
    this.splat({ x, y, r: d * 0.46, vx: 0, vy: 0, ink: 1.5, water: 0 });
    this.spring(x, y, d * 0.42, 1.1, 320);
  }

  /** 落白子：一滴清水，把周围的淡墨推成一圈 */
  rinse(x: number, y: number, d: number): void {
    this.splat({ x, y, r: d * 0.46, vx: 0, vy: 0, ink: 0, water: 0.8 });
    this.spring(x, y, d * 0.45, 0.7, 320);
  }

  /** 子拿走了：黑的化成墨散掉，白的留下一圈水痕 */
  dissolve(x: number, y: number, d: number, black: boolean): void {
    this.splat({ x, y, r: d * 0.42, vx: 0, vy: 0, ink: black ? 0.8 : 0.16, water: 0 });
    this.spring(x, y, d * 0.42, 0.8, 380);
  }

  private spring(x: number, y: number, r: number, k: number, ms: number): void {
    if (!this.alive) return;
    this.springs.push({ x, y, r, k, at: performance.now(), ms });
    if (this.springs.length > 8) this.springs.shift();
  }

  private splat(s: Splat): void {
    if (!this.alive || document.hidden) return;
    if (this.queue.length > 60) this.queue.shift();
    this.queue.push(s);
    this.hot = performance.now() + REST;
    this.lively = this.hot;
    this.wake();
  }

  // ---------- 一帧 ----------

  wake(): void {
    if (this.gl && !this.raf && !document.hidden) {
      this.last = 0;
      this.raf = requestAnimationFrame(this.step);
    }
  }

  /** 首页有人在看：雾再走一会儿 */
  linger(): void {
    this.lively = performance.now();
    if (this.ambient) this.wake();
  }

  private readonly step = (now: number): void => {
    this.raf = 0;
    if (!this.gl || this.gl.isContextLost()) return;
    const real = this.last ? now - this.last : 16.7;
    const dt = Math.min(0.034, Math.max(0.004, real / 1000));
    const hot = now < this.hot && this.alive;
    let busy = hot;
    for (const s of [this.home, this.end]) {
      if (Math.abs(s.alpha - s.goal) > 0.003) {
        s.alpha += (s.goal - s.alpha) * (1 - Math.exp(-dt * (s.goal < s.alpha ? 20 : 6)));
        busy = true;
      } else s.alpha = s.goal;
      if (s.ms && s.bloom < 1.5) {
        const t = Math.max(0, Math.min(1, (now - s.from) / s.ms));
        // 先快后慢，像水慢慢走不动
        s.bloom = 1.5 * (1 - Math.pow(1 - t, 1.8));
        busy = true;
      }
    }
    // 雾：没人碰以后走一分半钟，再慢慢停住
    const want = this.ambient && this.alive && now - this.lively < 90_000 ? 1 : 0;
    const mist = want > 0 || this.drift > 0.01;
    this.drift += (want - this.drift) * (1 - Math.exp(-dt * 0.9));
    if (!mist) this.drift = 0;
    this.clock += dt * this.drift;
    this.watch(real, busy || mist);
    if (hot) this.sim(dt, Math.min(1, Math.exp(-dt * 4 * Math.max(0, 1 - (this.hot - now) / 1200))));
    else if (this.vel && this.dirty) this.wipe();
    // 只有雾在动时，隔一帧画一次就够了
    this.skip = !busy && !this.skip;
    if (busy || !this.skip || !mist) this.show();
    this.last = now;
    if (busy || mist) this.raf = requestAnimationFrame(this.step);
  };

  private dirty = false;
  /** 带不动：到这个时刻之前只留山，不流水（也可能只是别的程序一时在抢显卡，所以过一分钟再试） */
  private tired = 0;

  /** 跟不上就把画布调粗一点，还跟不上就不流了：宁可少些效果，也不能让人点不动 */
  private watch(ms: number, busy: boolean): void {
    if (!busy || !this.last || performance.now() < this.tired) return;
    this.slow = Math.max(0, this.slow + (ms > 24 ? Math.min(5, ms / 24) : -0.5));
    if (this.slow < 20) return;
    this.slow = 0;
    if (this.sharp > 1) this.sharp = Math.min(devicePixelRatio, this.sharp) * (ms > 70 ? 0.5 : 0.72);
    else {
      this.tired = performance.now() + 60_000;
      this.springs = [];
      this.queue = [];
    }
    this.resize(true);
  }

  private sim(dt: number, ease: number): void {
    const gl = this.gl!;
    if (!this.vel || !this.dye || !this.prs || !this.div) return;
    this.dirty = true;
    const asp = this.W / this.H;
    const use = (n: Name, out: Buf, tex: [string, WebGLTexture][]) => {
      const p = this.prog[n];
      gl.useProgram(p.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, out.f);
      gl.viewport(0, 0, out.w, out.h);
      tex.forEach(([k, t], i) => this.bind(p, k, t, i));
      gl.uniform1f(p.u.flip, 0);
      gl.uniform2f(p.u.asp, asp, 1);
      gl.uniform1f(p.u.dt, dt);
      gl.uniform1f(p.u.ease, ease);
      gl.uniform2f(p.u.px, 1 / out.w, 1 / out.h);
      return p;
    };
    const quad = () => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const now = this.queue.splice(0, SPLATS);
    const at = new Float32Array(SPLATS * 4);
    const val = new Float32Array(SPLATS * 4);
    const seg = new Float32Array(SPLATS * 2);
    now.forEach((s, i) => {
      at.set([s.x / this.W, s.y / this.H, s.r / this.H, s.ink ? 1 : 0], i * 4);
      val.set([s.vx / this.H, s.vy / this.H, s.ink, s.water], i * 4);
      seg.set([-(s.dx ?? 0) / this.W, -(s.dy ?? 0) / this.H], i * 2);
    });
    const put = (p: Prog) => {
      gl.uniform4fv(p.u.at, at);
      gl.uniform4fv(p.u.val, val);
      gl.uniform2fv(p.u.seg, seg);
      gl.uniform1i(p.u.n, now.length);
    };

    let p = use('move', this.vel[1], [['V', this.vel[0].t]]);
    put(p);
    gl.uniform2f(p.u.loss, WATER.drag, WATER.heal);
    quad();
    this.vel.reverse();

    p = use('spread', this.div, [['V', this.vel[0].t]]);
    const src = new Float32Array(32);
    const t0 = performance.now();
    this.springs = this.springs.filter((s) => t0 - s.at < s.ms);
    this.springs.forEach((s, i) => {
      const k = 1 - (t0 - s.at) / s.ms;
      src.set([s.x / this.W, s.y / this.H, s.r / this.H, (s.k * k * k * 2.6 * s.r) / this.H / (this.div!.h / 100)], i * 4);
    });
    gl.uniform4fv(p.u.src, src);
    quad();

    for (let i = 0; i < 8; i++) {
      use('press', this.prs[1], [['P', this.prs[0].t], ['D', this.div.t]]);
      quad();
      this.prs.reverse();
    }
    use('settle', this.vel[1], [['V', this.vel[0].t], ['P', this.prs[0].t]]);
    quad();
    this.vel.reverse();

    p = use('ink', this.dye[1], [['V', this.vel[0].t], ['K', this.dye[0].t], ['N', this.noise!]]);
    put(p);
    gl.uniform3f(p.u.rate, WATER.dry, WATER.soak, WATER.stain);
    gl.uniform2f(p.u.rate2, WATER.rinse, 0);
    quad();
    this.dye.reverse();
  }

  private show(): void {
    const gl = this.gl!;
    if (!this.vel || !this.dye) return;
    const p = this.prog.show;
    gl.useProgram(p.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.el.width, this.el.height);
    const none = this.blank!;
    const { home, end } = this;
    ([['V', this.vel[0].t], ['K', this.dye[0].t], ['N', this.noise!], ['A', home.ink ?? none], ['Aw', home.when ?? none], ['B', end.ink ?? none], ['Bw', end.when ?? none]] as [string, WebGLTexture][]).forEach(([k, t], i) => this.bind(p, k, t, i));
    gl.uniform1f(p.u.flip, 1);
    gl.uniform2f(p.u.asp, this.W / this.H, 1);
    gl.uniform2f(p.u.size, this.W, this.H);
    for (const [k, s] of [['ra', home], ['rb', end]] as const) {
      const b = s.el;
      gl.uniform4f(p.u[k], b.offsetLeft, b.offsetTop + (s === home ? (1 - s.alpha) * this.H * 0.05 : 0), b.offsetWidth || 1, b.offsetHeight || 1);
    }
    gl.uniform4f(p.u.alpha, home.ink ? home.alpha : 0, home.bloom, end.ink ? end.alpha : 0, end.bloom);
    gl.uniform3fv(p.u.paper, this.paper);
    gl.uniform3fv(p.u.tint, this.tint);
    gl.uniform1f(p.u.time, this.clock);
    gl.uniform1f(p.u.life, this.drift);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // ---------- 显卡里的准备 ----------

  /** 返回：都准备好了没有 */
  private build(): boolean {
    const gl = this.gl!;
    let ok = true;
    this.vel = this.dye = this.prs = this.div = null;
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const vs = shader(gl.VERTEX_SHADER, VERT);
    for (const name of Object.keys(SHADERS) as Name[]) {
      const p = gl.createProgram()!;
      const fs = shader(gl.FRAGMENT_SHADER, SHADERS[name]);
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.bindAttribLocation(p, 0, 'a');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
        console.error('ink shader', name, gl.getShaderInfoLog(fs), gl.getProgramInfoLog(p));
        ok = false;
      }
      const u: Prog['u'] = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
      for (let i = 0; i < n; i++) {
        const k = gl.getActiveUniform(p, i)!.name.replace('[0]', '');
        u[k] = gl.getUniformLocation(p, k);
      }
      this.prog[name] = { p, u };
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.noise = this.texture(256, 256, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fibre(), gl.REPEAT);
    this.blank = this.texture(1, 1, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4), gl.CLAMP_TO_EDGE);
    return ok;
  }

  private bind(p: Prog, name: string, t: WebGLTexture, unit: number): void {
    const gl = this.gl!;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(p.u[name] ?? null, unit);
  }

  private texture(w: number, h: number, inner: number, format: number, type: number, px: Uint8Array | null, wrap: number): WebGLTexture {
    const gl = this.gl!;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, type, px);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }

  private buf(w: number, h: number): Buf {
    const gl = this.gl!;
    const t = this.texture(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.CLAMP_TO_EDGE);
    const f = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { f, t, w, h };
  }

  private upload(s: Slot, art: Painting): void {
    const gl = this.gl!;
    if (s.ink) gl.deleteTexture(s.ink);
    if (s.when) gl.deleteTexture(s.when);
    s.ink = this.texture(art.W, art.H, gl.R8, gl.RED, gl.UNSIGNED_BYTE, art.ink, gl.CLAMP_TO_EDGE);
    s.when = this.texture(art.w, art.h, gl.R8, gl.RED, gl.UNSIGNED_BYTE, art.when, gl.CLAMP_TO_EDGE);
  }

  private all(): Buf[] {
    return [...(this.vel ?? []), ...(this.dye ?? []), ...(this.prs ?? []), ...(this.div ? [this.div] : [])];
  }

  private wipe(): void {
    const gl = this.gl!;
    gl.clearColor(0, 0, 0, 0);
    for (const b of this.all()) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, b.f);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    this.dirty = false;
  }

  private resize(keep = false): void {
    const gl = this.gl;
    if (!gl) return;
    const w = this.el.clientWidth || innerWidth;
    const h = this.el.clientHeight || innerHeight;
    const k = Math.min(devicePixelRatio, this.sharp, Math.sqrt(2_200_000 / (w * h)));
    this.el.width = Math.round(w * k);
    this.el.height = Math.round(h * k);
    // 手机地址栏收起来只差一点高度：水不用重来
    if (!keep && (!this.vel || w !== this.W || Math.abs(h - this.H) > h * 0.2)) {
      for (const b of this.all()) {
        gl.deleteFramebuffer(b.f);
        gl.deleteTexture(b.t);
      }
      const size = (short: number): [number, number] => (w < h ? [short, Math.round((short * h) / w)] : [Math.round((short * w) / h), short]);
      const [vw, vh] = size(112);
      const [dw, dh] = size(w < h ? 300 : 420);
      this.vel = [this.buf(vw, vh), this.buf(vw, vh)];
      this.prs = [this.buf(vw, vh), this.buf(vw, vh)];
      this.div = this.buf(vw, vh);
      this.dye = [this.buf(dw, dh), this.buf(dw, dh)];
    }
    this.W = w;
    this.H = h;
    this.show();
    this.wake();
  }

  private look(): void {
    const css = getComputedStyle(document.documentElement);
    const dark = document.documentElement.dataset.theme === 'dark';
    const rgb = (name: string, spare: string) => {
      const v = css.getPropertyValue(name).trim();
      const m = (/^#[\da-f]{6}$/i.test(v) ? v : spare).slice(1);
      return [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16) / 255);
    };
    this.paper = rgb('--paper', dark ? '#101315' : '#f3f5f5');
    this.tint = rgb('--flow-ink', dark ? '#f4f7f8' : '#0c1011');
    this.wake();
  }
}

/** 不会流的浏览器：把画好的山直接放上去 */
function flat(box: HTMLElement, art: Painting): void {
  const c = document.createElement('canvas');
  c.width = art.W;
  c.height = art.H;
  const ctx = c.getContext('2d');
  if (!ctx) return;
  const img = ctx.createImageData(art.W, art.H);
  for (let i = 0; i < art.ink.length; i++) {
    img.data[i * 4] = 13;
    img.data[i * 4 + 1] = 16;
    img.data[i * 4 + 2] = 17;
    img.data[i * 4 + 3] = 255 * (1 - Math.exp(-3.4 * (art.ink[i] / 255) ** 2));
  }
  ctx.putImageData(img, 0, 0);
  box.replaceChildren(c);
}

let flow: Flow | null = null;
/** 别处拿它来落墨；没开起来（或者在测试里）就是 null */
export const water = (): Flow | null => flow;

export function startFlow(): Flow | null {
  const box = document.getElementById('peak');
  const el = box?.querySelector<HTMLCanvasElement>('.flow');
  const home = box?.querySelector<HTMLElement>('.peak-home');
  const end = box?.querySelector<HTMLElement>('.peak-end');
  if (!el || !home || !end) return null;
  flow = new Flow(el, home, end);
  // 有人在动：首页的雾再走一会儿
  addEventListener('pointerdown', () => flow?.linger(), { passive: true, capture: true });
  return flow;
}
