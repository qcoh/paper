'use strict'

const fs = require('node:fs/promises')
const {join} = require('node:path')
const {loadImage} = require('@napi-rs/canvas')
const {detect,surface} = require('../src/scan')
const {variants,scoreSample,summarize} = require('./evaluation')

async function run(folder) {
  const results = []
  const entries = await fs.readdir(folder,{withFileTypes:true})
  const ids = entries.filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort()
  for(const id of ids) {
    try {
      const gt = JSON.parse(await fs.readFile(join(folder,id,'ground-truth.json'),'utf8'))
      const image = await loadImage(await fs.readFile(join(folder,id,'image.jpg')))
      results.push(scoreSample(id,image,gt,detect,surface,results.length))
    } catch(error) {
      console.error(`${id}: ${error.message}`)
    }
  }
  if(!results.length) throw Error(`No usable samples in ${folder}`)
  console.log(`${results.length} evaluated, ${ids.length-results.length} skipped.`)
  console.table(summarize(results).map(([variant,misses,pass,mean,p90,medianMs,p90Ms])=>({variant,misses,pass,mean,p90,medianMs,p90Ms})))
  console.log('Image averages: edge distances and gain in % of diagonal, IoU in [0,1]. Positive gain means lower mean error.')
  console.log('GT edges: %d annotated, %d assumed straight from corners.',results.filter(r=>r.gt.edges).length,results.filter(r=>!r.gt.edges).length)
  console.table(require('./edges').summarizeEdges(results,Object.keys(variants)))
  await fs.writeFile('ablations.json',JSON.stringify({variants,results},null,2)+'\n')
}

run(process.argv[2] || 'dataset').catch(error=>{
  console.error(error.message)
  process.exitCode = 1
})
