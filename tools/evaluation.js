'use strict'

const {performance} = require('node:perf_hooks')
const {edgeEvaluator} = require('./edges')
const variants = {
  baseline:{},
  'No RGB fallback':{colorFallback:false},
  'Single threshold':{thresholds:[160]},
  'Single angle':{angles:[0]},
  'No border rejection':{rejectBorder:false},
  'Fill weighting':{weightFill:true},
  'No smoothing':{smooth:false},
  'Resolution 420':{resolution:420}
}

function evaluate(points,{width,height,corners}) {
  if(!points) return {points:null,pass:false,error:null}
  const diagonal = Math.hypot(width,height)
  let error = Infinity, distances, rotation
  for(let shift=0;shift<4;shift++) {
    const values = corners.map(([x,y],i)=>{
      const p = points[(i+shift)%4]
      return 100*Math.hypot((p.x-x)*width,(p.y-y)*height)/diagonal
    })
    const mean = values.reduce((a,b)=>a+b)/4
    if(mean<error) { error=mean; distances=values; rotation=shift }
  }
  return {points,rotation,distances,error,pass:Math.max(...distances)<=2}
}

function scoreSample(id,image,gt,detector,makeSurface,index=0) {
  if(!Array.isArray(gt.corners) || gt.corners.length!==4 || !gt.corners.every(pair=>
    Array.isArray(pair) && pair.length===2 && pair.every(v=>Number.isFinite(v) && v>=0 && v<=1)
  )) throw Error('Invalid corners')
  if(image.width!==gt.width || image.height!==gt.height) throw Error('Dimensions differ')
  const scale = Math.min(1,1500/Math.max(image.width,image.height))
  const ctx = makeSurface(image.width*scale,image.height*scale)
  ctx.drawImage(image,0,0,ctx.canvas.width,ctx.canvas.height)
  const scores = {}
  const entries = Object.entries(variants)
  if(index===0) {
    for(const [,options] of entries) detector(ctx.canvas,options)
  }
  for(let i=0;i<entries.length;i++) {
    const [name,options] = entries[(index+i)%entries.length]
    const start = performance.now()
    const points = detector(ctx.canvas,options)
    const durationMs = performance.now()-start
    scores[name] = {...evaluate(points,gt),durationMs}
  }
  const evaluator = edgeEvaluator(ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height),gt)
  for(const score of Object.values(scores)) {
    const {points,rotation} = score
    score.edges = points ? evaluator.compare(points.map((_,i)=>points[(i+rotation)%4])) : null
  }
  return {id,gt,gtEdges:evaluator.gt,scores}
}

function summarize(results) {
  const rows = []
  for(const name of Object.keys(variants)) {
    const scores = results.map(row=>row.scores[name])
    const errors = scores.map(s=>s.error).filter(Number.isFinite).sort((a,b)=>a-b)
    const times = scores.map(s=>s.durationMs).sort((a,b)=>a-b)
    const n = errors.length, m = times.length
    const medianMs = (times[Math.floor((m-1)/2)]+times[Math.floor(m/2)])/2
    const cells = [name,scores.length-n,`${scores.filter(s=>s.pass).length}/${scores.length}`,
      n ? (errors.reduce((a,b)=>a+b)/n).toFixed(2)+'%' : '—',
      n ? errors[Math.ceil(.9*n)-1].toFixed(2)+'%' : '—',
      medianMs.toFixed(2),times[Math.ceil(.9*m)-1].toFixed(2)]
    rows.push(cells)
  }
  return rows
}

module.exports = {variants,scoreSample,summarize}
