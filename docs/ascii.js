// Усе на сторінці складається з літер і цифр. Перший прохід рахує колір і густину кожної клітинки, другий ставить туди символ.
const CHARS = '.,:;-=+*!?abc0123456789$#W@вуликВУЛИК%&';
const LEVELS = 22;
export const SCENE = { eye: 0, bee: 1, comb: 2, folder: 3, globe: 4, terminal: 5, lock: 6, rocket: 7, image: 20 };
const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const CELLS = `precision highp float;precision highp int;
uniform vec2 uRes,uCell,uC,uGaze,uEdge;uniform float uS,uOpen,uPupil,uT,uIn,uDive,uDark,uMorph,uHero,uWide;uniform int uA,uB;uniform sampler2D uImg;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float at(float x){return clamp((x+1.32)/2.6,0.,1.);}
float lower(float x){float t=at(x);return mix(-.13,.05,t)-.37*pow(max(sin(3.14159*pow(t,1.12)),0.),.85);}
float upper(float x){float t=at(x);float u=mix(-.13,.05,t)+.60*pow(max(sin(3.14159*pow(t,.88)),0.),.72);return mix(lower(x)+.01,u,uOpen);}
float lash(vec2 p,float side,float num,float reach){
  float e=side>0.?p.y-upper(p.x):lower(p.x)-p.y;
  if(e<0.)return 0.;
  float x0=p.x/(1.+e*1.25+e*e*1.4)-side*.02*e;
  float e0=side>0.?p.y-upper(x0):lower(x0)-p.y;
  float id=floor(x0*num),r=h(vec2(id,side*7.+3.)),t=at(x0);
  float len=reach*mix(.55,1.,r)*pow(max(sin(3.14159*t),0.),.35)*mix(.75,1.25,t);
  float k=1.-e0/max(len,.001);
  if(k<0.||t<=.01||t>=.99)return 0.;
  float w=.62*k+.12;
  return smoothstep(w,w*.45,abs(fract(x0*num)-.5-(r-.5)*.3)*2.)*mix(.55,1.,k);
}
void eye(vec2 cell,vec2 q,out float v,out vec3 col){
  vec2 p=(q-uC)/uS;p.y=-p.y;
  vec2 g=uGaze*(1.-smoothstep(0.,.4,uDive));
  float zoom=exp(uDive*uDive*4.2);
  p=(p-g)/zoom+g;
  vec3 ink=mix(vec3(.10,.075,.06),vec3(.96,.90,.82),uDark);col=ink;
  v=0.;float U=upper(p.x),L=lower(p.x),t=at(p.x);
  bool inside=p.y<U&&p.y>L&&t>0.&&t<1.;
  if(inside){
    vec2 d=p-g;float r=length(d)/.46;vec2 dir=d/max(length(d),.0001);
    float sh=smoothstep(0.,.24,U-p.y),lum;
    if(r<1.){
      float pr=uPupil;
      float f=n(dir*7.+r*.9)*.45+n(dir*19.+r*2.2)*.35+n(dir*41.+r*3.)*.2;
      lum=.12+f*.95+.42*exp(-pow((r-pr-.13)/.11,2.));
      lum*=mix(.25,1.,smoothstep(1.,.76,r));lum+=.30*smoothstep(.1,-.4,d.y)*smoothstep(1.,.7,r);
      lum*=mix(.4,1.,sh);
      lum=clamp(lum,0.,1.);
      vec3 deep=mix(vec3(.45,.10,.02),vec3(.62,.16,.03),uDark),mid=mix(vec3(.80,.32,.02),vec3(1.,.50,.06),uDark),hi=mix(vec3(.90,.52,.05),vec3(1.,.86,.42),uDark);
      col=lum<.5?mix(deep,mid,lum*2.):mix(mid,hi,lum*2.-1.);
      v=mix(.98-lum*.62,.16+lum*.84,uDark);
      float pu=smoothstep(pr+.03,pr-.02,r);
      v=mix(v,mix(1.,0.,uDark),pu);col=mix(col,ink,pu);
    }else{
      lum=(.95-.45*pow(abs(p.x+.02)/1.3,2.))*mix(.35,1.,sh)*mix(.6,1.,smoothstep(0.,.1,p.y-L));
      lum-=.22*smoothstep(1.18,1.,r);
      lum-=.12*smoothstep(.62,.8,n(vec2(p.x*7.,p.y*26.)));
      v=mix((1.-lum)*.75,lum*.52,uDark);
      col=mix(ink,mix(vec3(.55,.20,.12),vec3(1.,.72,.55),uDark),.35);
    }
    float c1=smoothstep(.105,.07,length((p-g*1.1-vec2(-.15,.17))*vec2(1.,.8))),c2=smoothstep(.05,.03,length(p-g*1.1-vec2(.16,-.15)));
    float c=max(c1,c2*.8)*step(.5,uOpen);
    v=mix(v,mix(0.,1.,uDark),c);col=mix(col,vec3(1.),c*uDark);
    v=max(v,smoothstep(.035,.0,U-p.y)*.9);
  }else{
    float e=p.y-U,b=L-p.y,far=smoothstep(1.45,.55,length(p*vec2(.86,1.15)));
    float edge=(t>0.&&t<1.)?max(smoothstep(.05,.015,e)*step(0.,e),.55*smoothstep(.035,.01,b)*step(0.,b)):0.;
    float cr=abs(e-.17-.05*sin(t*3.14159)),crease=e>0.?.7*exp(-pow(cr/.028,2.))*smoothstep(.02,.2,t)*smoothstep(1.,.85,t):0.;
    float hatch=.30*far*smoothstep(.35,.75,n(vec2(p.x*5.,(e>0.?e:b)*34.+n(p*3.)*5.)));
    v=max(max(edge,crease),hatch);
    v=max(v,max(lash(p,1.,15.,.44),.75*lash(p,-1.,13.,.17)));
    col=mix(ink,mix(vec3(.62,.24,.05),vec3(1.,.55,.18),uDark),.45*far);
  }
  float deepK=smoothstep(.5,.8,uDive);
  v*=1.-deepK;
  vec2 s=(q-uRes*.5)/min(uRes.x,uRes.y);
  float star=step(.988,h(cell+9.))*(.35+.5*sin(uT*2.+h(cell)*40.)*.5+.25);
  float R=.16,o=length(s)/R,sph=sqrt(max(1.-o*o,0.)),lit=max(dot(vec3(s/R,sph),normalize(vec3(-.5,-.6,.65))),0.);
  float orb=o<1.?.28+.72*lit:.55*exp(-(o-1.)*2.2);
  if(uDive>.45){
    if(o>=1.)orb*=step(h(cell+3.),orb*3.2);else star=0.;
    float w=max(star,orb*(.9+.2*h(cell+floor(uT*6.))))*deepK;
    if(w>v){v=w;col=orb>star?mix(vec3(.75,.02,.12),vec3(1.,.42,.62),o<1.?lit:.25):vec3(1.,.88,.76);}
  }
}

mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float bx(vec3 p,vec3 b,float r){vec3 d=abs(p)-b+r;return length(max(d,0.))+min(max(d.x,max(d.y,d.z)),0.)-r;}
float el(vec3 p,vec3 r){float a=length(p/r),b=length(p/(r*r));return a*(a-1.)/max(b,.001);}
float cp(vec3 p,vec3 a,vec3 b,float r){vec3 q=p-a,e=b-a;return length(q-e*clamp(dot(q,e)/dot(e,e),0.,1.))-r;}
float hx(vec3 p,float r,float d){vec3 k=vec3(-.8660254,.5,.57735);p=abs(p);p.xy-=2.*min(dot(k.xy,p.xy),0.)*k.xy;vec2 e=vec2(length(p.xy-vec2(clamp(p.x,-k.z*r,k.z*r),r))*sign(p.y-r),p.z-d);return min(max(e.x,e.y),0.)+length(max(e,0.));}
vec2 mn(vec2 a,vec2 b){return a.x<b.x?a:b;}
// Матеріали: 1 мед, 2 темний, 3 світлий, 4 помаранчевий, 5 червоний, 6 скло, 7 вогонь, 8 папір, 9 екран, 10 земля, 11 море
vec2 bee(vec3 p){
  vec3 q=vec3(p.xy,abs(p.z));
  vec2 d=vec2(el(p-vec3(.46,-.06,0),vec3(.58,.36,.36)),sin(p.x*14.5+.6)>-.1?1.:2.);
  d=mn(d,vec2(el(p-vec3(-.14,.05,0),vec3(.32,.31,.31)),4.));
  d=mn(d,vec2(length(p-vec3(-.54,.01,0))-.225,2.));
  d=mn(d,vec2(el(q-vec3(-.62,.06,.14),vec3(.09,.13,.08)),3.));
  d=mn(d,vec2(cp(q,vec3(-.62,.18,.07),vec3(-.88,.46,.17),.022),2.));
  d=mn(d,vec2(length(q-vec3(-.88,.46,.17))-.045,4.));
  for(int i=0;i<3;i++){float x=-.28+float(i)*.2;d=mn(d,vec2(cp(q,vec3(x,-.18,.14),vec3(x+.06,-.56-.04*sin(uT*3.+float(i)),.24),.026),2.));}
  d=mn(d,vec2(cp(p,vec3(1.,-.08,0),vec3(1.17,-.1,0),.018),2.));
  vec3 w=q-vec3(-.06,.27,.1);w.yz=rot(.55+.5*sin(uT*26.))*w.yz;w.xy=rot(-.5)*w.xy;
  d=mn(d,vec2(el(w-vec3(.02,.44,0),vec3(.25,.47,.035)),6.));
  return d;
}
vec2 comb(vec3 p){
  vec2 s=vec2(1.0739,.62),a=mod(p.xy,s)-s*.5,b=mod(p.xy-s*.5,s)-s*.5,g=dot(a,a)<dot(b,b)?a:b,id=floor((p.xy-g)*10.+.5);
  vec3 q=vec3(g,p.z);float k=h(id),l=.5+.5*sin(uT*.9+k*40.);
  vec2 d=vec2(max(hx(q,.302,.22),-hx(q-vec3(0,0,.14),.245,.22)),4.);
  return mn(d,vec2(hx(q,.25,-.06+.25*l*step(.25,k)),k>.86?7.:1.));
}
vec2 globe(vec3 p){
  float land=n(p.xy*2.3+p.z*1.9)+.5*n(p.yz*4.7+p.x*3.);
  vec2 d=vec2(length(p)-.82-(land>.84?.02:0.),land>.84?10.:11.);
  vec3 o=vec3(cos(uT*.9),.35*sin(uT*.9),sin(uT*.9))*1.08;
  d=mn(d,vec2(length(p-o)-.075,5.));
  vec3 r=p;r.xy=rot(.32)*r.xy;return d;
}
vec2 folder(vec3 p){
  float s=.5+.5*sin(uT*1.1);
  vec2 d=vec2(min(bx(p-vec3(0,0,-.13),vec3(.88,.56,.04),.03),bx(p-vec3(-.52,.58,-.13),vec3(.33,.11,.04),.03)),4.);
  d=mn(d,vec2(bx(p-vec3(.02,.10+.30*s,-.02),vec3(.72,.5,.016),.01),8.));
  vec3 q=p-vec3(0,-.56,.05);q.yz=rot(-.24)*q.yz;
  return mn(d,vec2(bx(q-vec3(0,.43,0),vec3(.9,.44,.04),.03),1.));
}
vec2 term(vec3 p){
  vec3 a=p-vec3(0,.14,0);
  vec2 d=vec2(bx(a,vec3(1.,.64,.09),.05),(a.z>.06&&abs(a.x)<.9&&abs(a.y)<.54)?9.:2.);
  d=mn(d,vec2(bx(p-vec3(0,-.6,-.02),vec3(.12,.14,.05),.02),2.));
  return mn(d,vec2(bx(p-vec3(0,-.76,.05),vec3(.46,.04,.24),.03),4.));
}
vec2 lock(vec3 p){
  float up=.10*smoothstep(.75,1.,sin(uT*.8));
  bool key=p.z>.12&&(length(p.xy-vec2(0,-.18))<.105||(abs(p.x)<.05&&p.y<-.18&&p.y>-.44));
  vec2 d=vec2(bx(p-vec3(0,-.28,0),vec3(.62,.46,.23),.1),key?2.:1.);
  vec3 q=p-vec3(0,.2+up,0);
  float a=q.y>0.?length(q.xy)-.37:abs(q.x)-.37;
  return mn(d,vec2(max(length(vec2(a,q.z))-.095,-q.y-.35),3.));
}
vec2 rocket(vec3 p){
  p.xy=rot(.42)*p.xy;p.y-=.03*sin(uT*9.);
  float y=p.y;
  vec2 d=vec2(max(el(p-vec3(0,.12,0),vec3(.35,.92,.35)),-y-.52),y>.56?5.:3.);
  d=mn(d,vec2(length(p-vec3(0,.27,.24))-.15,6.));
  vec3 q=vec3(abs(p.x),p.y,p.z),w=vec3(abs(p.z),p.y,p.x);q.y+=q.x*.85;w.y+=w.x*.85;
  d=mn(d,vec2(min(bx(q-vec3(.38,-.14,0),vec3(.2,.2,.035),.02),bx(w-vec3(.38,-.14,0),vec3(.2,.2,.035),.02)),5.));
  float f=.34+.12*n(vec2(uT*9.,p.x*5.));
  return mn(d,vec2(el(p-vec3(0,-.62-f*.6,0),vec3(.17,f,.17)),7.));
}
vec2 map(vec3 p,int id){
  if(id==1)return bee(p);if(id==2)return comb(p);if(id==3)return folder(p);
  if(id==4)return globe(p);if(id==5)return term(p);if(id==6)return lock(p);return rocket(p);
}
vec3 mcol(float m){
  if(m<1.5)return vec3(1.,.72,.16);if(m<2.5)return vec3(.42,.30,.24);if(m<3.5)return vec3(1.,.93,.84);
  if(m<4.5)return vec3(.96,.47,.10);if(m<5.5)return vec3(1.,.20,.33);if(m<6.5)return vec3(.55,.86,.94);
  if(m<7.5)return vec3(1.,.55,.12);if(m<8.5)return vec3(1.,.96,.88);if(m<9.5)return vec3(1.,.66,.25);
  if(m<10.5)return vec3(1.,.60,.18);return vec3(.30,.62,.74);
}
void solid(int id,vec2 q,out float v,out vec3 col){
  vec2 p=(q-uC)/uS;p.y=-p.y;v=0.;col=vec3(1);
  float yaw=.55*sin(uT*.55)+uGaze.x*1.1,pit=-.22-uGaze.y*.9;
  if(id==1){
    if(uWide>.5){float k=smoothstep(1.4,1.45,abs(p.x));if(k>.5){float sd=sign(p.x);p.x-=sd*1.95;p.y+=sd*.32+.1*sin(uT*1.3+sd);p/=.52;yaw+=sd*.7;}}
    p.y-=.06*sin(uT*1.7)-.16;p.x-=.12;
  }
  if(id==2){yaw=.32*sin(uT*.3)+uGaze.x*.5;pit=-.42-uGaze.y*.5;}
  if(id==4)yaw=uT*.45+uGaze.x*2.;
  if(id==7){yaw=uT*.7;pit=-.05;}
  vec3 o=vec3(p,2.6),d=vec3(0,0,-1);
  o.yz=rot(pit)*o.yz;d.yz=rot(pit)*d.yz;o.xz=rot(yaw)*o.xz;d.xz=rot(yaw)*d.xz;
  float t=0.;vec2 m=vec2(1.,0.);
  for(int i=0;i<64;i++){m=map(o+d*t,id);if(m.x<.004||t>6.)break;t+=m.x*.78;}
  if(m.x>.03||t>6.)return;
  vec3 s=o+d*t;vec2 e=vec2(.006,0);
  vec3 nn=normalize(vec3(map(s+e.xyy,id).x,map(s+e.yxy,id).x,map(s+e.yyx,id).x)-map(s-e.yyy,id).x);
  vec3 L=normalize(vec3(-.55,.75,.6));L.yz=rot(pit)*L.yz;L.xz=rot(yaw)*L.xz;
  float df=max(dot(nn,L),0.),rim=pow(1.-max(dot(nn,-d),0.),3.),sp=pow(max(dot(reflect(d,nn),L),0.),18.);
  float mt=m.y,lum=.16+.72*df+.22*rim+.45*sp;
  if(mt>1.5&&mt<2.5)lum*=.5;
  if(mt>6.5&&mt<7.5)lum=.75+.25*n(s.xy*9.+uT*4.);
  if(mt>7.5&&mt<8.5)lum*=(abs(s.x)<.56&&sin(s.y*52.)>.35)?.42:1.;
  if(mt>8.5&&mt<9.5){
    float row=floor((s.y-.14+.54)/.12),T=mod(uT*1.5,9.),left=(s.x+.84)/1.68,len=.2+.65*h(vec2(row,3.)),line=8.-row;
    float on=step(line,T)*step(left,min(len,line<floor(T)?1.:fract(T)*1.1))*step(.02,left)*step(.3,fract((s.y+.40)/.12))*step(.18,h(vec2(floor(left*22.),row)));
    lum=.10+.9*on;
  }
  if(mt>9.5){vec2 g=vec2(atan(s.z,s.x)*3.82,asin(clamp(s.y/.84,-1.,1.))*3.82);if(mt>10.5)lum*=.55+.7*step(.86,max(abs(fract(g.x)*2.-1.),abs(fract(g.y)*2.-1.)));}
  lum=clamp(lum,0.,1.);
  vec3 c=mcol(mt);
  col=mix(c*mix(.50,.86,lum),c*mix(.62,1.08,lum),uDark);
  v=mix(1.02-lum*.74,.10+lum*.90,uDark);
  if(id==2){float f=smoothstep(uRes.x*.5,uRes.x*.28,abs(q.x-uC.x))*smoothstep(1.32,.85,abs(p.y));v*=f;}
}
void scene(int id,vec2 cell,vec2 q,out float v,out vec3 col){if(id==0)eye(cell,q,v,col);else solid(id,q,v,col);}

void main(){
  vec2 cell=floor(gl_FragCoord.xy),q=(cell+.5)*uCell;
  float v=0.;vec3 col=vec3(1);
  if(uA==20){
    col=texture2D(uImg,q/uRes).rgb;float m=max(col.r,max(col.g,col.b)),l=dot(col,vec3(.3,.59,.11));
    v=.12+.88*pow(l,.85);col=mix(col,col/max(m,.05),.45);
    gl_FragColor=vec4(col,clamp(v+(h(cell+floor(uT*5.+h(cell)*9.))-.5)*.07,.05,.999));return;
  }
  float k=uMorph*1.5-(.35*n(cell*.17)+q.x/uRes.x*.9+.06);
  scene(uMorph>0.&&k>0.?uB:uA,cell,q,v,col);
  vec3 ink=mix(vec3(.10,.075,.06),vec3(.96,.90,.82),uDark);
  float fl=h(cell+floor(uT*7.+h(cell)*7.)*.37);
  if(uMorph>0.&&abs(k)<.09){v=max(v,step(.45,fl)*fl);col=mix(ink,vec3(.95,.40,.06),.6);}
  if(v>.04)v+=(fl-.5)*.14;
  if(uHero>.5){
  float seen=uIn*2.6-(length((q-uC)/uS)+.55*n(cell*.13));
  if(seen<0.){
    float row=cell.y,len=h(vec2(row,2.))*.55+.08,x=q.x/uRes.x,ind=.04+.05*floor(h(vec2(row,5.))*4.);
    float word=step(.22,h(vec2(floor(cell.x/(3.+floor(h(vec2(row,8.))*5.))),row)));
    v=(x>ind&&x<ind+len&&h(vec2(row,1.))>.35?1.:0.)*word*(.25+.5*h(cell+floor(uT*3.)))*smoothstep(0.,.12,uIn+.12)*step(row/ceil(uRes.y/uCell.y),uIn*5.);
    col=ink;
  }else if(seen<.12)v=max(v,.8*h(cell+uT));

  v*=mix(smoothstep(uEdge.x,uEdge.x*1.5,q.y)*smoothstep(uEdge.y+uCell.y,uEdge.y-uCell.y*7.,q.y),1.,smoothstep(.03,.2,uDive));

  }
  gl_FragColor=vec4(clamp(col,0.,1.),clamp(v,0.,.999));
}`;
const GLYPHS = `precision highp float;
uniform vec2 uRes,uCell,uGrid;uniform float uBg,uTint;uniform sampler2D uAtlas,uCells;
void main(){
  vec2 fc=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y),cell=floor(fc/uCell);
  vec4 c=texture2D(uCells,(cell+.5)/uGrid);
  float i=min(floor(c.a*${LEVELS}.),${LEVELS - 1}.),a=c.a<.03?0.:texture2D(uAtlas,vec2((i+fract(fc.x/uCell.x))/${LEVELS}.,fract(fc.y/uCell.y))).a;
  vec3 back=mix(vec3(.043,.035,.031)*uBg,c.rgb*.56,uTint);
  gl_FragColor=vec4(mix(back,c.rgb,a),max(a,max(uBg,uTint)));
}`;

export function createEngine(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const build = src => {
    const p = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, src]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
    gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
    const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  };
  let cells, glyphs;
  try { cells = build(CELLS); glyphs = build(GLYPHS); } catch (e) { console.error(e); return null; }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const texture = filter => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
  const img = texture(gl.LINEAR), atlases = new Map(), grids = new Map(), fbo = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, img); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

  function atlas(cw, ch) {
    if (atlases.has(cw)) return atlases.get(cw);
    const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    c.width = cw; c.height = ch;
    const setup = () => { x.font = `600 ${ch * .95}px Consolas, Menlo, "Courier New", monospace`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff'; };
    setup();
    // Символи впорядковуються за тим, скільки фарби вони справді займають.
    const all = [...CHARS].map(s => { x.clearRect(0, 0, cw, ch); x.fillText(s, cw / 2, ch / 2); let n = 0; const d = x.getImageData(0, 0, cw, ch).data; for (let i = 3; i < d.length; i += 4) n += d[i]; return [s, n]; }).sort((a, b) => a[1] - b[1]);
    const max = all.at(-1)[1];
    c.width = cw * LEVELS; setup();
    for (let i = 0; i < LEVELS; i++) {
      const want = (i + .6) / LEVELS * max, s = all.reduce((a, b) => Math.abs(b[1] - want) < Math.abs(a[1] - want) ? b : a)[0];
      x.save(); x.beginPath(); x.rect(i * cw, 0, cw, ch); x.clip(); x.fillText(s, (i + .5) * cw, ch / 2); x.restore();
    }
    const t = texture(gl.LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    atlases.set(cw, t); return t;
  }
  function grid(cols, rows) {
    const key = `${cols}x${rows}`;
    if (grids.has(key)) return grids.get(key);
    if (grids.size > 12) { for (const t of grids.values()) gl.deleteTexture(t); grids.clear(); }
    const t = texture(gl.NEAREST); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    grids.set(key, t); return t;
  }
  return {
    // w, h і cw у фізичних пікселях
    draw({ w, h, cw, image, tint = 0, bg = 0, ...o }) {
      const ch = Math.round(cw * 1.6), cols = Math.ceil(w / cw), rows = Math.ceil(h / ch), letters = atlas(cw, ch), target = grid(cols, rows);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, img);
      if (image) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      gl.viewport(0, 0, cols, rows); gl.useProgram(cells.p);
      const v = { uC: [w / 2, h / 2], uGaze: [0, 0], uEdge: [0, 0], uS: h / 2.3, uOpen: 1, uPupil: .37, uT: 0, uIn: 2, uDive: 0, uDark: 0, uMorph: 0, uHero: 0, uWide: 0, uA: 0, uB: 0, ...o, uRes: [w, h], uCell: [cw, ch] };
      for (const [k, x] of Object.entries(v)) { const l = cells.u[k]; if (!l) continue; if (Array.isArray(x)) gl.uniform2f(l, ...x); else if (k === 'uA' || k === 'uB') gl.uniform1i(l, x); else gl.uniform1f(l, x); }
      if (cells.u.uImg) gl.uniform1i(cells.u.uImg, 1);
      gl.bindTexture(gl.TEXTURE_2D, null); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.useProgram(glyphs.p);
      gl.bindTexture(gl.TEXTURE_2D, letters); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, target);
      gl.uniform1i(glyphs.u.uAtlas, 0); gl.uniform1i(glyphs.u.uCells, 2);
      gl.uniform2f(glyphs.u.uRes, w, h); gl.uniform2f(glyphs.u.uCell, cw, ch); gl.uniform2f(glyphs.u.uGrid, cols, rows); gl.uniform1f(glyphs.u.uBg, bg); gl.uniform1f(glyphs.u.uTint, tint);
      gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0);
      return { cols, rows };
    },
  };
}
