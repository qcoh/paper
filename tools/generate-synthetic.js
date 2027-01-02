'use strict'

const fs = require('node:fs/promises')
const {join} = require('node:path')
const {createCanvas} = require('@napi-rs/canvas')

const groups = ['baseline','low-contrast','perspective','tight-framing','distractors']
const width = 1000, height = 800

function random(seed) {
  return ()=>{
    seed = (seed+0x6d2b79f5)|0
    let n = Math.imul(seed^(seed>>>15),seed|1)
    n ^= n+Math.imul(n^(n>>>7),n|61)
    return ((n^(n>>>14))>>>0)/4294967296
  }
}

function project(range,group) {
  const strong = group==='perspective', tight = group==='tight-framing'
  const aspect = range(0,1)<.5 ? 1/Math.sqrt(2) : Math.sqrt(2)
  const yaw = range(-1,1)*(strong ? .9 : .35)
  const pitch = range(-1,1)*(strong ? .8 : .3)
  const roll = range(-1,1)*(strong ? .8 : .45)
  const distance = range(3.2,4.7)
  const points = [[-aspect,-1],[aspect,-1],[aspect,1],[-aspect,1]].map(([x,y])=>{
    const u = x*Math.cos(yaw), z = -x*Math.sin(yaw)
    const v = y*Math.cos(pitch)-z*Math.sin(pitch)
    const depth = distance+y*Math.sin(pitch)+z*Math.cos(pitch)
    return [(u*Math.cos(roll)-v*Math.sin(roll))/depth,(u*Math.sin(roll)+v*Math.cos(roll))/depth]
  })
  const xs = points.map(p=>p[0]), ys = points.map(p=>p[1])
  const left = Math.min(...xs), top = Math.min(...ys)
  const w = Math.max(...xs)-left, h = Math.max(...ys)-top
  const margin = tight ? range(3,14) : range(35,65)
  const scale = Math.min((width-2*margin)/w,(height-2*margin)/h)*(tight ? 1 : range(.62,.95))
  const dx = range(margin,width-margin-w*scale), dy = range(margin,height-margin-h*scale)
  return points.map(([x,y])=>[dx+(x-left)*scale,dy+(y-top)*scale])
}

function polygon(ctx,points) {
  ctx.beginPath()
  ctx.moveTo(...points[0])
  for(const p of points.slice(1)) ctx.lineTo(...p)
  ctx.closePath()
  ctx.fill()
}

const radius2 = (width/2)**2+(height/2)**2

function radial(x,y,k) {
  const dx = x-width/2, dy = y-height/2
  const factor = k*(dx*dx+dy*dy)/radius2
  return [x+dx*factor,y+dy*factor]
}

function cameraImage(image,{radialK,blurPx,noiseSigma},rng) {
  const output = createCanvas(width,height), ctx = output.getContext('2d')
  ctx.filter = `blur(${blurPx}px)`
  ctx.drawImage(image,0,0)
  const source = ctx.getImageData(0,0,width,height).data
  const frame = ctx.createImageData(width,height)
  for(let y=0;y<height;y++) {
    for(let x=0;x<width;x++) {
      const [sx,sy] = radial(x+.5,y+.5,radialK)
      const u = Math.max(0,Math.min(width-1,sx-.5)), v = Math.max(0,Math.min(height-1,sy-.5))
      const ix = Math.floor(u), iy = Math.floor(v), fx = u-ix, fy = v-iy
      const a = 4*(iy*width+ix), b = a+(ix<width-1 ? 4 : 0)
      const down = iy<height-1 ? width*4 : 0, dest = 4*(y*width+x)
      const noise = (rng()+rng()-1)*Math.sqrt(6)*noiseSigma
      for(let c=0;c<3;c++) {
        const top = source[a+c]*(1-fx)+source[b+c]*fx
        const bottom = source[a+down+c]*(1-fx)+source[b+down+c]*fx
        frame.data[dest+c] = top*(1-fy)+bottom*fy+noise
      }
      frame.data[dest+3] = 255
    }
  }
  ctx.putImageData(frame,0,0)
  return output
}

function distortPoint([sx,sy],k,iterations=8) {
  let x = sx, y = sy
  for(let i=0;i<iterations;i++) {
    const [u,v] = radial(x,y,k)
    x += sx-u
    y += sy-v
  }
  return [x,y]
}

function printShapes(ctx,points,range,paper) {
  ctx.save()
  ctx.clip()
  ctx.shadowColor = 'transparent'
  const ink = Math.round(paper-range(45,Math.min(215,paper))), inset = range(.012,.065)
  const color = `rgb(${ink},${ink},${ink})`
  const at = (u,v)=>[0,1].map(i=>
    (1-v)*((1-u)*points[0][i]+u*points[1][i])+v*((1-u)*points[3][i]+u*points[2][i]))
  ctx.strokeStyle = ctx.fillStyle = color
  for(let i=0;i<20;i++) {
    const u=range(.08,.92), v=range(.08,.92), r=range(.018,.09)
    const sides = [3,4,32][i%3], phase=range(0,Math.PI)
    polygon(ctx,Array.from({length:sides},(_,j)=>{
      const a=phase+2*Math.PI*j/sides
      return at(Math.max(.008,Math.min(.992,u+r*Math.cos(a))),Math.max(.008,Math.min(.992,v+r*Math.sin(a))))
    }))
  }
  for(let i=0;i<4;i++) {
    ctx.save()
    const [x,y]=points[i], [u,v]=points[(i+1)%4]
    const length=Math.hypot(u-x,v-y)
    ctx.translate(x,y)
    ctx.rotate(Math.atan2(v-y,u-x))
    const gap=inset*length, thickness=range(2,8)
    ctx.fillRect(.1*length,gap,.8*length,thickness)
    ctx.lineWidth=range(2,6)
    ctx.beginPath()
    ctx.moveTo(.12*length,gap+thickness)
    ctx.quadraticCurveTo(.5*length,gap+.12*length,.88*length,gap+thickness)
    ctx.stroke()
    for(let j=0;j<12;j++) ctx.fillRect((.14+j*.06)*length,gap+thickness,.035*length,range(.01,.06)*length)
    ctx.restore()
  }
  ctx.restore()
  return {ink,inset}
}

function folds(points,seed) {
  const rng = random(seed^0x73ac), range = (a,b)=>a+(b-a)*rng()
  const i = rng()<.5 ? 0 : 1
  const [a,b,c,d] = points.map((_,j)=>points[(i+j)%4])
  const angle = Math.atan2(d[1]+c[1]-a[1]-b[1],d[0]+c[0]-a[0]-b[0])+range(-.06,.06)
  const dx = Math.cos(angle), dy = Math.sin(angle)
  const projections = points.map(([x,y])=>x*dx+y*dy)
  const start = Math.min(...projections), span = Math.max(...projections)-start
  const margin = Math.min(...points.flatMap(([x,y])=>[x,y,width-x,height-y]))
  const amplitude = Math.min(span*range(.01,.026),margin*.45)*(rng()<.5 ? 1 : -1)
  const positions = rng()<.5 ? [range(.42,.58)] : [range(.27,.39),range(.61,.73)]
  const creases = positions.map((at,j)=>({at,depth:range(.25,.55)*(j ? -1 : 1)}))
  return {dx,dy,start,span,amplitude,creases}
}

function bend(x,y,{dx,dy,start,span,amplitude,creases},sign=1) {
  const t = ((x*dx+y*dy)-start)/span
  let shift = .6*4*t*(1-t)
  for(const {at,depth} of creases) shift+=depth*Math.min(t/at,(1-t)/(1-at))
  const distance = sign*amplitude*shift
  return [x-dy*distance,y+dx*distance]
}

function foldedSheet(ctx,paper,fold) {
  const source = paper.getImageData(0,0,width*2,height*2).data
  const frame = paper.createImageData(width*2,height*2)
  for(let y=0;y<height*2;y++) for(let x=0;x<width*2;x++) {
    const [u,v] = bend((x+.5)/2,(y+.5)/2,fold,-1)
    if(u<0 || v<0 || u>=width || v>=height) continue
    const src = 4*(Math.floor(v*2)*width*2+Math.floor(u*2)), dest = 4*(y*width*2+x)
    for(let c=0;c<4;c++) frame.data[dest+c]=source[src+c]
  }
  paper.putImageData(frame,0,0)
  ctx.drawImage(paper.canvas,0,0,width,height)
}

const luma = ([r,g,b])=>(77*r+150*g+29*b)/256

function palette(seed,low) {
  const rng = random(seed^0x73c1), range = (a,b)=>a+(b-a)*rng()
  const kind = ['yellow-gray','color-gray','gray-color','different-hues','similar-hues'][(seed+Math.floor(seed/5))%5]
  function tint(level,hue,strength) {
    const rgb = [0,2,4].map(i=>Math.cos((hue-i)*Math.PI/3))
    const offsets = rgb.map(x=>x-luma(rgb))
    const scale = strength*Math.min((255-level)/Math.max(...offsets),-level/Math.min(...offsets))
    return offsets.map(x=>Math.round(level+x*scale))
  }
  const yellow = kind==='yellow-gray', similar = kind==='similar-hues'
  const level = yellow ? range(135,180) : range(80,210)
  const hue = yellow ? range(.68,.93) : range(0,6)
  const strength = yellow ? range(.9,1) : range(.55,.95)
  const paperRgb = tint(level,hue,kind==='gray-color' ? 0 : strength)
  const backgroundHue = hue+(similar ? range(.08,.25) : range(2,4))
  const backgroundStrength = kind.endsWith('-gray') ? 0 : similar ? strength : range(.55,.95)
  const gap = low || yellow || kind==='different-hues' ? range(-6,6) : range(-35,35)
  const backgroundRgb = [0,.5,1].map(()=>tint(level+gap+range(-4,4),backgroundHue,backgroundStrength))
  return {kind,paperRgb,backgroundRgb,lumaGaps:backgroundRgb.map(rgb=>luma(paperRgb)-luma(rgb))}
}

function render(seed,group,profile) {
  const rng = random(seed), range = (a,b)=>a+(b-a)*rng()
  const points = project(range,group)
  const source = createCanvas(width*2,height*2), ctx = source.getContext('2d')
  ctx.scale(2,2)
  const gray = value=>`rgb(${[value,value,value].map(Math.round).join(',')})`
  const color = profile==='color' ? palette(seed,group==='low-contrast') : null
  const fold = profile==='folded' || color ? folds(points,seed) : null
  const low = group==='low-contrast', faint = profile==='low-contrast' || (fold && low)
  const exposure = faint ? range(75,250) : range(221,250)
  const paper = color ? luma(color.paperRgb) : exposure
  const contrast = faint ? {paper:Math.round(paper),gaps:[]} : null
  const gap = faint ? 2+12*random(seed^0x51b7)() : 0
  const gradient = ctx.createLinearGradient(0,range(0,height),width,range(0,height))
  const tint = [range(-20,20),range(-20,20),range(-20,20)]
  for(const stop of [0,.5,1]) {
    const level = faint ? paper-gap-range(0,4) : low ? paper-range(4,28) : range(40,175)
    if(faint) contrast.gaps.push(paper-level)
    const channels = color ? color.backgroundRgb[stop*2] : tint.map(t=>Math.round(level+t*(faint ? .15 : low ? .25 : 1)))
    gradient.addColorStop(stop,`rgb(${channels.join(',')})`)
  }
  ctx.fillStyle = gradient
  ctx.fillRect(0,0,width,height)
  for(let i=0;i<2200;i++) {
    ctx.fillStyle = rng()<.5 ? '#ffffff10' : '#00000010'
    ctx.fillRect(range(0,width),range(0,height),range(.5,4),range(.5,2))
  }
  if(group==='distractors') {
    for(let i=0;i<8;i++) {
      ctx.save()
      ctx.translate(range(0,width),range(0,height))
      ctx.rotate(range(-1,1))
      ctx.strokeStyle = gray(range(40,245))
      ctx.lineWidth = range(2,10)
      ctx.strokeRect(0,0,range(70,450),range(30,320))
      ctx.restore()
    }
  }
  if(!low && rng()<.65) {
    ctx.shadowColor = '#00000055'
    ctx.shadowBlur = range(12,28)
    ctx.shadowOffsetY = range(4,14)
  }
  const shapes = !!fold || faint || profile==='shapes'
  const camera = shapes || profile==='camera' ? {
    radialK:range(-1,1)*(group==='tight-framing' ? .004 : .025),
    blurPx:range(.45,1.3),
    noiseSigma:range(2,7),
    paperRgb:[range(-10,5),range(-8,5),range(-15,8)].map(t=>Math.round(paper+t))
  } : null
  if(color) camera.paperRgb = color.paperRgb
  else if(faint) camera.paperRgb = tint.map(t=>Math.round(paper+t*.15))
  if(shapes) {
    const margin = Math.min(...points.flatMap(([x,y])=>[x,y,width-x,height-y]))
    const clearance = fold ? margin-1.5*Math.abs(fold.amplitude) : margin
    camera.radialK = rng()<.5 ? -range(.02,.14)*Math.min(1,clearance/80) : range(.035,.18)
    camera.blurPx = range(.4,2.4)
    camera.noiseSigma = range(2,18)
  }
  const sheet = fold ? createCanvas(width*2,height*2).getContext('2d') : ctx
  if(fold) sheet.scale(2,2)
  sheet.fillStyle = camera ? `rgb(${camera.paperRgb.join(',')})` : gray(paper)
  polygon(sheet,points)
  const print = shapes ? printShapes(sheet,points,range,paper) : null
  if(fold) foldedSheet(ctx,sheet,fold)
  const image = createCanvas(width,height)
  image.getContext('2d').drawImage(source,0,0,width,height)
  const output = camera ? cameraImage(image,camera,rng) : image
  function label(x,y) {
    const point = fold ? bend(x,y,fold) : [x,y]
    const [px,py] = camera ? distortPoint(point,camera.radialK,shapes ? 24 : 8) : point
    return [px/width,py/height]
  }
  const gt = {width,height,corners:points.map(([x,y])=>label(x,y)),group,seed}
  if(fold) gt.fold = fold
  if(camera) {
    gt.camera = camera
    if(color) gt.color = color
    else if(faint) gt.contrast = contrast
    if(shapes) gt.print = print
    const intervals = shapes ? 128 : 16
    gt.edges = points.map(([x,y],i)=>{
      const [u,v] = points[(i+1)%points.length]
      return Array.from({length:intervals+1},(_,j)=>{
        return label(x+(u-x)*j/intervals,y+(v-y)*j/intervals)
      })
    })
  }
  return {image:output.toBuffer('image/jpeg',82),gt}
}

async function run([folder='synthetic-dataset',countArg='100',seedArg='42',profile='clean',...extra]) {
  const count = Number(countArg), seed = Number(seedArg)
  if(extra.length || !['clean','camera','shapes','low-contrast','folded','color'].includes(profile) || !Number.isSafeInteger(count) || count<1 || !Number.isInteger(seed) || seed<0 || seed>0xffffffff) {
    throw Error('Usage: node tools/generate-synthetic.js [new-output-directory] [positive-count] [uint32-seed] [clean|camera|shapes|low-contrast|folded|color]')
  }
  await fs.mkdir(folder)
  for(let i=0;i<count;i++) {
    const {image,gt} = render((seed+i)>>>0,groups[i%groups.length],profile)
    const sample = join(folder,String(i+1).padStart(4,'0'))
    await fs.mkdir(sample)
    await Promise.all([
      fs.writeFile(join(sample,'image.jpg'),image),
      fs.writeFile(join(sample,'ground-truth.json'),JSON.stringify(gt,null,2)+'\n')
    ])
  }
  console.log(`Generated ${count} image/ground-truth pairs in ${folder}.`)
}

run(process.argv.slice(2)).catch(error=>{
  console.error(error.code==='EEXIST' ? 'Output directory already exists; choose a new directory.' : error.message)
  process.exitCode = 1
})
