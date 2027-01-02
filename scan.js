'use strict'

function surface(w,h) {
  const canvas = typeof document==='undefined' ? require('@napi-rs/canvas').createCanvas(1,1) : document.createElement('canvas')
  canvas.width = Math.max(1,Math.round(w))
  canvas.height = Math.max(1,Math.round(h))
  return canvas.getContext('2d',{willReadFrequently:true})
}

function cross(a,b,c) {
  return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)
}

function valid(q) {
  return q.every((a,i)=>cross(a,q[(i+1)%4],q[(i+2)%4]) > .002)
}

function grayscale({width,height,data}) {
  const gray = new Uint8Array(width*height)
  for(let i=0,j=0;i<gray.length;i++,j+=4) gray[i]=(77*data[j]+150*data[j+1]+29*data[j+2])>>8
  return gray
}

function borderMedian(data,w,h,stride=1,channel=0) {
  const histogram = new Uint32Array(256)
  let count = 0
  for(let y=0;y<h;y++) {
    for(let x=0;x<w;x++) {
      if(y>=5 && y<h-5 && x===5 && w>10) x=w-5
      histogram[data[(y*w+x)*stride+channel]]++
      count++
    }
  }
  let background = 0, total = 0
  while(background<255 && (total+=histogram[background])<count/2) background++
  return background
}

function backgroundThresholds(gray,w,h) {
  const background = borderMedian(gray,w,h)
  return [200,230,Math.min(255,background+5),Math.min(255,background+15),Math.min(255,background+30)]
}

function squaredColorDistance({data,width:w,height:h}) {
  const [r,g,b] = [0,1,2].map(channel=>borderMedian(data,w,h,4,channel))
  const distance = new Uint32Array(w*h)
  for(let i=0,j=0;i<distance.length;i++,j+=4) {
    const dr = data[j]-r, dg = data[j+1]-g, db = data[j+2]-b
    distance[i] = dr*dr+dg*dg+db*db
  }
  return distance
}

function smoothGray(gray,w) {
  const temp = new Uint8Array(gray.length)
  for(let i=0;i<gray.length;i++) {
    const x = i%w
    const left = x ? gray[i-1] : gray[i]
    const right = x<w-1 ? gray[i+1] : gray[i]
    temp[i] = (left+2*gray[i]+right+2)>>2
  }
  for(let i=0;i<gray.length;i++) {
    const top = i>=w ? temp[i-w] : temp[i]
    const bottom = i<gray.length-w ? temp[i+w] : temp[i]
    gray[i] = (top+2*temp[i]+bottom+2)>>2
  }
}

function detect(source,{
  resolution=360, thresholds, angles=[0,-.39,.39],
  rejectBorder=true, weightFill=false, smooth=true, colorFallback=true
}={}) {
  const scale = Math.min(1,resolution/Math.max(source.width,source.height))
  const ctx = surface(source.width*scale,source.height*scale)
  const {width:w,height:h} = ctx.canvas
  ctx.drawImage(source,0,0,w,h)
  const image = ctx.getImageData(0,0,w,h)
  const gray = grayscale(image)
  if(smooth) smoothGray(gray,w)
  const mask = new Uint8Array(w*h), queue = new Int32Array(w*h)
  const left=new Int32Array(h), right=new Int32Array(h)
  function edgeEvidence(q) {
    let total = 0
    for(let i=0;i<4;i++) {
      const a = q[i], b = q[(i+1)%4]
      const dx = (b.x-a.x)*w, dy = (b.y-a.y)*h, length = Math.hypot(dx,dy)
      const nx = -dy/length, ny = dx/length
      for(let j=1;j<=32;j++) {
        const x = a.x*w+dx*j/33, y = a.y*h+dy*j/33
        const sample = t=>gray[Math.min(h-1,Math.max(0,Math.floor(y+t*ny)))*w+Math.min(w-1,Math.max(0,Math.floor(x+t*nx)))]
        total+=Math.max(0,Math.min(60,sample(3)-sample(-3)))
      }
    }
    return total/128
  }
  let best = 0, points = null, count
  function add(i) {
    if(mask[i]) { mask[i]=0; queue[count++]=i }
  }
  function segment(values,threshold) {
    for(let i=0;i<mask.length;i++) mask[i]=values[i]>=threshold
    for(let start=0;start<mask.length;start++) {
      if(!mask[start]) continue
      count=0
      let border=0
      add(start)
      for(let j=0;j<count;j++) {
        const i=queue[j], x=i%w
        if(!x || x===w-1 || i<w || i>=w*(h-1)) border++
        if(x) add(i-1)
        if(x<w-1) add(i+1)
        add(i-w)
        add(i+w)
      }
      if(count<w*h*.06 || (rejectBorder && border>(w+h)*.28)) continue
      left.fill(w*h)
      right.fill(-1)
      for(let j=0;j<count;j++) {
        const i=queue[j], y=Math.floor(i/w)
        left[y]=Math.min(left[y],i)
        right[y]=Math.max(right[y],i)
      }
      let ends=0
      for(let j=0;j<count;j++) {
        const i=queue[j], y=Math.floor(i/w)
        if(i===left[y] || i===right[y]) queue[ends++]=i
      }
      for(const angle of angles) {
        const c=Math.cos(angle), s=Math.sin(angle), q=[]
        const peaks=[-Infinity,-Infinity,-Infinity,-Infinity]
        for(let j=0;j<ends;j++) {
          const x=queue[j]%w, y=Math.floor(queue[j]/w)
          const u=x*c+y*s, v=y*c-x*s
          const values=[-u-v,u-v,u+v,v-u]
          for(let k=0;k<4;k++) if(values[k]>peaks[k]) {
            peaks[k]=values[k]
            q[k]={x:(x+.5)/w,y:(y+.5)/h}
          }
        }
        if(!valid(q)) continue
        const area=(cross(q[0],q[1],q[2])+cross(q[0],q[2],q[3]))/2
        const fill = count/(area*w*h)
        if(fill<.55 || fill>1.15) continue
        const base = weightFill ? area*(1-Math.abs(1-fill))**2 : area
        const score = base*(1+edgeEvidence(q)/30)
        if(score>best) { best=score; points=q }
      }
    }
  }
  for(const threshold of thresholds ?? backgroundThresholds(gray,w,h)) segment(gray,threshold)
  if(!points && colorFallback) {
    const distance = squaredColorDistance(image)
    for(const threshold of [56,10]) {
      segment(distance,3*threshold*threshold)
      if(points) break
    }
  }
  return points
}

const intervals = 96

function fitEdge(image,a,b) {
  const {width:w,height:h,data} = image
  const dx = (b.x-a.x)*(w-1), dy = (b.y-a.y)*(h-1), length = Math.hypot(dx,dy)
  const limit = Math.floor(Math.min(length*.03,Math.min(w,h)*.024))
  if(limit<4) return null
  const nx = -dy/length, ny = dx/length, width = 2*limit+1
  let scores=new Float32Array(width), next=new Float32Array(width)
  const previous=new Int16Array((intervals+1)*width)
  const strong=new Uint8Array(previous.length)
  const radius=Math.max(2,Math.ceil(length/300))
  const reach=Math.ceil(length/intervals*.85)+1
  const penalty=Float64Array.from({length:reach+1},(_,k)=>12*(k/reach)**2)
  const light=new Float32Array(width+2*radius)
  scores.fill(-Infinity)
  scores[limit]=0
  for(let i=1;i<=intervals;i++) {
    const t=i/intervals, x=a.x*(w-1)+t*dx, y=a.y*(h-1)+t*dy
    for(let j=0;j<light.length;j++) {
      const d=j-limit-radius, X=Math.round(x+nx*d), Y=Math.round(y+ny*d)
      const p=4*(Y*w+X)
      light[j]=X<0 || Y<0 || X>=w || Y>=h ? NaN : (data[p]+2*data[p+1]+data[p+2])/4
    }
    for(let j=0;j<width;j++) {
      const wide=light[j+2*radius]-light[j], narrow=light[j+radius+1]-light[j+radius-1]
      const edge=(.55*Math.min(60,wide)+.45*Math.min(60,narrow)) || 0
      const index=i*width+j, end=Math.min(reach,width-1-j)
      strong[index]=Math.fround(edge)>=12
      let best=-Infinity, step=0
      for(let k=Math.max(-reach,-j);k<=end;k++) {
        const value=scores[j+k]-penalty[Math.abs(k)]
        if(value>best) { best=value; step=k }
      }
      previous[index]=step
      next[j]=best+Math.max(0,edge)-.12*Math.abs(j-limit)
    }
    const swap=scores
    scores=next
    next=swap
  }
  const offsets = new Float64Array(intervals+1)
  let hits = 0, d = 0
  for(let i=intervals;i>0;i--) {
    const j = i*width+limit+d
    offsets[i] = d
    hits+=strong[j]
    d += previous[j]
  }
  if(hits<intervals*.55) return null
  const knots = [0]
  for(let i=8;i<intervals;i+=8) {
    const local = offsets.slice(i-4,i+5).sort()
    knots.push((local[2]+local[3]+local[4]+local[5]+local[6])/5)
  }
  knots.push(0)
  if(Math.max(...knots.map(Math.abs))<Math.max(1.5,length*.002)) return null
  for(let i=1;i<intervals;i++) {
    const k = Math.floor(i/8), t = i/8-k
    const p = knots[k], q = knots[k+1]
    const m = (q-(knots[k-1] ?? -q))/2, n = ((knots[k+2] ?? -p)-p)/2
    offsets[i] = p+(q-p)*t*t*(3-2*t)+t*(1-t)*((1-t)*m-t*n)
  }
  return {offsets,x:nx/(w-1),y:ny/(h-1)}
}

function fitEdges(image,points,sides) {
  if(!valid(points)) return false
  for(const i of sides) points[i]={...points[i],curve:fitEdge(image,points[i],points[(i+1)%4])}
  return true
}

const cells=64, stride=cells+1
function harmonic(q,weights,W,H) {
  if(!q.some(p=>p.curve)) return null
  const mesh=new Float32Array(stride*stride*2)
  for(const [side,start,step] of [[0,0,1],[1,cells,stride],[2,stride*stride-1,-1],[3,cells*stride,-stride]]) {
    const {curve}=q[side]
    if(!curve) continue
    for(let i=1;i<cells;i++) {
      const t=i/cells, a=(1-t)*weights[side], b=t*weights[(side+1)%4]
      const u=intervals*b/(a+b), k=Math.floor(u)
      const d=curve.offsets[k]+(u-k)*(curve.offsets[k+1]-curve.offsets[k])
      const j=2*(start+step*i)
      mesh[j]=d*curve.x
      mesh[j+1]=d*curve.y
    }
  }
  const pitch=2*stride, shared=new Float32Array(pitch)
  const common=(a,b)=>a*b>0 ? Math.sign(a)*Math.min(Math.abs(a),Math.abs(b)) : 0
  for(let i=0;i<=cells;i++) {
    shared[2*i]=common(mesh[i*pitch],mesh[i*pitch+2*cells])
    shared[2*i+1]=common(mesh[2*i+1],mesh[cells*pitch+2*i+1])
  }
  function shift(sign) {
    for(let y=0;y<=cells;y++) for(let x=0;x<=cells;x++) {
      mesh[y*pitch+2*x]+=sign*shared[2*y]
      mesh[y*pitch+2*x+1]+=sign*shared[2*x+1]
    }
  }
  shift(-1)
  const wx=.5/(1+(W/H)**2), wy=.5-wx
  for(let pass=0;pass<180;pass++) {
    let change=0
    for(let y=1;y<cells;y++) for(let i=y*pitch+2;i<(y+1)*pitch-2;i++) {
      const delta=wx*(mesh[i-2]+mesh[i+2])+wy*(mesh[i-pitch]+mesh[i+pitch])-mesh[i]
      mesh[i]+=1.9*delta
      change=Math.max(change,Math.abs(delta))
    }
    if(change<1e-7) break
  }
  shift(1)
  return mesh
}

function readPixels(canvas) {
  return canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height)
}

function rectify({width,height,data},points) {
  const w=width-1,h=height-1
  const length=(a,b)=>Math.hypot((a.x-b.x)*w,(a.y-b.y)*h)
  const [a,b,c,d]=points
  const wide=Math.max(length(a,b),length(c,d))+1, tall=Math.max(length(a,d),length(b,c))+1
  const scale=Math.min(1,Math.sqrt(width*height/(wide*tall)))
  const W=Math.max(1,Math.round(wide*scale)), H=Math.max(1,Math.round(tall*scale))
  if(!points.some(p=>p.curve) && a.x===0 && a.y===0 && b.x===1 && b.y===0 && c.x===1 && c.y===1 && d.x===0 && d.y===1) return new ImageData(data,width,height)
  const dx=a.x-b.x+c.x-d.x, dy=a.y-b.y+c.y-d.y, det=cross(c,b,d)
  const g=(dx*(d.y-c.y)-dy*(d.x-c.x))/det, k=(dy*(b.x-c.x)-dx*(b.y-c.y))/det
  const bx=b.x*(1+g)-a.x, by=b.y*(1+g)-a.y, ex=d.x*(1+k)-a.x, ey=d.y*(1+k)-a.y
  const z=[1,1+g,1+g+k,1+k]
  const mesh=harmonic(points,z,W,H)
  const result=new ImageData(W,H), out=result.data, row=new Float32Array(stride*2)
  const columns=new Float64Array(W), fractions=new Float64Array(W), indices=new Uint16Array(W)
  for(let x=0;x<W;x++) {
    const u=x/Math.max(1,W-1), i=Math.min(cells-1,Math.floor(u*cells))
    columns[x]=u
    fractions[x]=u*cells-i
    indices[x]=2*i
  }
  let dest=0
  for(let y=0;y<H;y++) {
    const v=y/Math.max(1,H-1)
    if(mesh) {
      const j=Math.min(cells-1,Math.floor(v*cells)), t=v*cells-j
      for(let i=0;i<row.length;i++) row[i]=(1-t)*mesh[j*row.length+i]+t*mesh[(j+1)*row.length+i]
    }
    for(let x=0;x<W;x++,dest+=4) {
      const u=columns[x], divisor=1+g*u+k*v
      let X=(a.x+bx*u+ex*v)/divisor, Y=(a.y+by*u+ey*v)/divisor
      if(mesh) {
        const t=fractions[x], j=indices[x]
        X+=row[j]+t*(row[j+2]-row[j])
        Y+=row[j+1]+t*(row[j+3]-row[j+1])
      }
      X=Math.min(w,Math.max(0,X*w))
      Y=Math.min(h,Math.max(0,Y*h))
      const ix=Math.floor(X), iy=Math.floor(Y), fx=X-ix, fy=Y-iy
      const p=4*(iy*width+ix), r=ix<w?4:0, down=iy<h?4*width:0
      const q=p+down, rx=1-fx, ry=1-fy
      out[dest]=ry*(rx*data[p]+fx*data[p+r])+fy*(rx*data[q]+fx*data[q+r])
      out[dest+1]=ry*(rx*data[p+1]+fx*data[p+r+1])+fy*(rx*data[q+1]+fx*data[q+r+1])
      out[dest+2]=ry*(rx*data[p+2]+fx*data[p+r+2])+fy*(rx*data[q+2]+fx*data[q+r+2])
      out[dest+3]=255
    }
  }
  return result
}

function filtered(image,mode,copy=true) {
  if(mode==='Original') return image
  const {width:w,height:h}=image, gray=grayscale(image), sums=new Uint32Array(w)
  const color=mode==='Color'
  const result=copy ? new ImageData(image.data.slice(),w,h) : image
  const pixels=result.data, radius=Math.max(3,Math.round(Math.min(w,h)/40))
  const widths=new Uint32Array(w)
  for(let x=0;x<w;x++) widths[x]=Math.min(w,x+radius+1)-Math.max(0,x-radius)
  for(let y=0;y<Math.min(h,radius);y++) for(let x=0;x<w;x++) sums[x]+=gray[y*w+x]
  for(let y=0;y<h;y++) {
    const add=(y+radius)*w, remove=(y-radius-1)*w
    if(add<gray.length) for(let x=0;x<w;x++) sums[x]+=gray[add+x]
    if(remove>=0) for(let x=0;x<w;x++) sums[x]-=gray[remove+x]
    const rows=Math.min(h,y+radius+1)-Math.max(0,y-radius)
    let sum=0
    for(let x=0;x<Math.min(w,radius);x++) sum+=sums[x]
    for(let x=0,i=y*w;x<w;x++,i++) {
      if(x+radius<w) sum+=sums[x+radius]
      if(x>radius) sum-=sums[x-radius-1]
      const avg=sum/(rows*widths[x]), j=i*4
      if(color) {
        const gain=265/Math.max(110,avg)
        pixels[j]=pixels[j]*gain-6
        pixels[j+1]=pixels[j+1]*gain-6
        pixels[j+2]=pixels[j+2]*gain-6
      } else pixels[j]=pixels[j+1]=pixels[j+2]=gray[i]<Math.max(50,avg*.92)?0:255
    }
  }
  return result
}

function rotated(image,turns) {
  if(!turns) return image
  const {width:w,height:h,data} = image
  const result = turns%2 ? new ImageData(h,w) : new ImageData(w,h)
  const src = new Uint32Array(data.buffer,data.byteOffset,w*h)
  const dst = new Uint32Array(result.data.buffer)
  const step = turns===1 ? h : turns===2 ? -1 : -h
  for(let y=0;y<h;y++) {
    let index = turns===1 ? h-1-y : turns===2 ? (h-y)*w-1 : (w-1)*h+y
    for(let x=0;x<w;x++,index+=step) dst[index] = src[y*w+x]
  }
  return result
}

function exportCanvas(source,points,mode,release,turns) {
  const image = rectify(readPixels(source),points)
  if(release) source.width = 1
  const result = rotated(filtered(image,mode,false),turns)
  const ctx = surface(result.width,result.height)
  ctx.putImageData(result,0,0)
  return ctx.canvas
}

function pdf(jpeg,w,h) {
  const parts = [], offsets = [0], encoder = new TextEncoder()
  let size = 0
  function push(value) {
    const chunk = typeof value==='string'?encoder.encode(value):value
    parts.push(chunk)
    size += chunk.size ?? chunk.length
  }
  function object(body,stream) {
    offsets.push(size)
    push(`${offsets.length-1} 0 obj\n<< ${body} `)
    if(stream) {
      push(`/Length ${stream.size ?? stream.length} >>\nstream\n`)
      push(stream)
      push('\nendstream')
    } else push('>>')
    push('\nendobj\n')
  }
  const scale = 842/Math.max(w,h), W = Math.round(w*scale), H = Math.round(h*scale)
  push('%PDF-1.4\n%âãÏÓ\n')
  object('/Type /Catalog /Pages 2 0 R')
  object('/Type /Pages /Kids [3 0 R] /Count 1')
  object(`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Scan 4 0 R >> >> /Contents 5 0 R`)
  object(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,jpeg)
  object('',`q ${W} 0 0 ${H} 0 0 cm /Scan Do Q`)
  const start = size
  push('xref\n0 6\n0000000000 65535 f \n')
  for(const offset of offsets.slice(1)) push(`${String(offset).padStart(10,'0')} 00000 n \n`)
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
  return new Blob(parts,{type:'application/pdf'})
}

if(typeof module!=='undefined') module.exports = {detect,surface,fitEdges}
