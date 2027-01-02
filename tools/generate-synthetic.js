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

function render(seed,group) {
  const rng = random(seed), range = (a,b)=>a+(b-a)*rng()
  const points = project(range,group)
  const source = createCanvas(width*2,height*2), ctx = source.getContext('2d')
  ctx.scale(2,2)
  const gray = value=>`rgb(${[value,value,value].map(Math.round).join(',')})`
  const paper = range(221,250), low = group==='low-contrast'
  const gradient = ctx.createLinearGradient(0,range(0,height),width,range(0,height))
  const tint = [range(-20,20),range(-20,20),range(-20,20)]
  for(const stop of [0,.5,1]) {
    const level = low ? paper-range(4,28) : range(40,175)
    const channels = tint.map(t=>Math.round(level+t*(low ? .25 : 1)))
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
  ctx.fillStyle = gray(paper)
  polygon(ctx,points)
  const image = createCanvas(width,height)
  image.getContext('2d').drawImage(source,0,0,width,height)
  return {
    image:image.toBuffer('image/jpeg',82),
    gt:{width,height,corners:points.map(([x,y])=>[x/width,y/height]),group,seed}
  }
}

async function run([folder='synthetic-dataset',countArg='100',seedArg='42',...extra]) {
  const count = Number(countArg), seed = Number(seedArg)
  if(extra.length || !Number.isSafeInteger(count) || count<1 || !Number.isInteger(seed) || seed<0 || seed>0xffffffff) {
    throw Error('Usage: npm run synthetic -- [new-output-directory] [positive-count] [uint32-seed]')
  }
  await fs.mkdir(folder)
  for(let i=0;i<count;i++) {
    const {image,gt} = render((seed+i)>>>0,groups[i%groups.length])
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
