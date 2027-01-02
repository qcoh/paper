'use strict'

const {performance} = require('node:perf_hooks')
const {fitEdges} = require('../src/scan')

function boundary(points,w,h) {
  return points.map(({x,y,curve},i)=>{
    const b = points[(i+1)%4]
    const offsets = curve ? curve.offsets : [0,0]
    return Array.from(offsets,(d,j)=>{
      const t = j/(offsets.length-1)
      return [(x+t*(b.x-x)+d*(curve?.x ?? 0))*w,(y+t*(b.y-y)+d*(curve?.y ?? 0))*h]
    })
  })
}

function segments(line) {
  return line.slice(1).map(([u,v],i)=>{
    const [x,y] = line[i], dx=u-x, dy=v-y
    return {x,y,dx,dy,length:Math.hypot(dx,dy)}
  }).filter(s=>s.length>0)
}

function distances(from,to,scale) {
  const path = segments(from), target = segments(to)
  if(!path.length || !target.length) throw Error('Empty edge')
  const length = path.reduce((sum,s)=>sum+s.length,0)
  let k=0, start=0
  return Array.from({length:97},(_,i)=>{
    const at = length*i/96
    while(k<path.length-1 && at>start+path[k].length) start+=path[k++].length
    const s = path[k], t = (at-start)/s.length
    const x = s.x+t*s.dx, y = s.y+t*s.dy
    let best = Infinity
    for(const p of target) {
      const a=x-p.x, b=y-p.y
      const u=Math.max(0,Math.min(1,(a*p.dx+b*p.dy)/(p.length*p.length)))
      best=Math.min(best,(a-u*p.dx)**2+(b-u*p.dy)**2)
    }
    return Math.sqrt(best)*scale
  })
}

function spans(edges,h) {
  const rows = Array.from({length:h},()=>[])
  for(const edge of edges) for(const {x,y,dx,dy} of segments(edge)) {
    const first = Math.max(0,Math.ceil(Math.min(y,y+dy)-.5))
    const end = Math.min(h,Math.ceil(Math.max(y,y+dy)-.5))
    for(let i=first;i<end;i++) rows[i].push(x+(i+.5-y)*dx/dy)
  }
  for(const row of rows) row.sort((a,b)=>a-b)
  return rows
}

function iou(a,b) {
  let total=0, overlap=0
  for(let y=0;y<a.length;y++) {
    const p=a[y], q=b[y]
    for(let i=1;i<p.length;i+=2) {
      total+=p[i]-p[i-1]
      for(let j=1;j<q.length;j+=2) overlap+=Math.max(0,Math.min(p[i],q[j])-Math.max(p[i-1],q[j-1]))
    }
    for(let j=1;j<q.length;j+=2) total+=q[j]-q[j-1]
  }
  return total ? overlap/(total-overlap) : 0
}

function edgeEvaluator(image,gt) {
  const {width:w,height:h}=gt
  const corners=gt.corners.map(([x,y])=>({x,y}))
  if(!gt.edges && gt.camera) throw Error('Missing camera edges')
  const truth=gt.edges ? gt.edges.map(edge=>edge.map(([x,y])=>[x*w,y*h])) : boundary(corners,w,h)
  if(truth.length!==4 || truth.some(edge=>edge.length<2 || edge.some(p=>!p.every(Number.isFinite)))) throw Error('Invalid edges')
  const rows=spans(truth,h), scale=100/Math.hypot(w,h)
  const cache=new Map()
  function measure(points) {
    const edges=boundary(points,w,h)
    const errors=edges.flatMap((edge,i)=>[
      ...distances(edge,truth[i],scale),...distances(truth[i],edge,scale)
    ]).sort((a,b)=>a-b)
    return {mean:errors.reduce((a,b)=>a+b)/errors.length,p95:errors[Math.ceil(.95*errors.length)-1],max:errors.at(-1),iou:iou(rows,spans(edges,h))}
  }
  function compare(points) {
    const key=JSON.stringify(points)
    if(cache.has(key)) return cache.get(key)
    const copy=points.map(p=>({...p}))
    const straight=measure(copy)
    const start=performance.now()
    if(!fitEdges(image,copy,[0,1,2,3])) throw Error('Invalid fitting corners')
    const fitMs=performance.now()-start
    const fitted=measure(copy)
    const result={straight,fitted,gain:straight.mean-fitted.mean,fitMs,curves:copy.filter(p=>p.curve).length}
    cache.set(key,result)
    return result
  }
  return {gt:compare(corners),compare}
}

function summarizeEdges(results,names) {
  const rows=[]
  for(const name of ['GT',...names]) {
    const pairs=results.map(r=>name==='GT' ? r.gtEdges : r.scores[name].edges).filter(Boolean)
    const avg=fn=>pairs.length ? (pairs.reduce((s,p)=>s+fn(p),0)/pairs.length).toFixed(4) : '—'
    for(const mode of ['straight','fitted']) {
      const row={corners:name,mode,samples:`${pairs.length}/${results.length}`}
      for(const field of ['mean','p95','max','iou']) row[field]=avg(p=>p[mode][field])
      if(mode==='fitted') {
        const improved=pairs.filter(p=>p.gain>1e-8).length, worse=pairs.filter(p=>p.gain< -1e-8).length
        Object.assign(row,{gain:avg(p=>p.gain),improved,unchanged:pairs.length-improved-worse,worse,fitMs:avg(p=>p.fitMs)})
      }
      rows.push(row)
    }
  }
  return rows
}

module.exports={edgeEvaluator,summarizeEdges}
