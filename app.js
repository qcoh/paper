'use strict'

const $ = id=>document.getElementById(id)
const video = document.querySelector('video'), input = document.querySelector('input')
const view = $('view'), ctx = view.getContext('2d'), lens = $('lens')
let source, preview, points, mode, screen, imported, generation = 0, drag = -1
const full = ()=>[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}]
const message = text=>{ $('status').textContent = text }

function show(stage,title,text) {
  pendingShare = null
  if(stage!=='save') rectified = filteredPreview = null
  if(stage==='capture') cropPixels = null
  screen = stage
  resetZoom()
  $('spinner').hidden = true
  $('title').textContent = title
  message(text)
  for(const name of ['capture','crop','save']) $(name).hidden = stage!==name
  setPanel(null)
  $('restart').hidden = view.hidden = stage==='capture'
  video.hidden = stage!=='capture' || !video.srcObject
  $('empty').hidden = stage!=='capture' || !video.hidden
  view.style.cursor = stage==='crop'?'crosshair':'default'
  finishDrag()
}

function stopCamera() {
  video.srcObject?.getTracks().forEach(track=>track.stop())
  video.srcObject = null
}

async function camera() {
  const id = ++generation
  source = preview = imported = null
  $('open').disabled = false
  view.width = 1
  stopCamera()
  show('capture','Scan a document','Starting camera…')
  $('snap').disabled = true
  $('snap').textContent = 'Capture'
  try {
    const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:4096},height:{ideal:3072}}})
    if(id!==generation) return stream.getTracks().forEach(track=>track.stop())
    video.srcObject = stream
    video.hidden = false
    $('empty').hidden = true
    await video.play()
    if(id!==generation) return
    message('Fit all four corners in the frame.')
  } catch {
    if(id!==generation) return
    stopCamera()
    show('capture','Scan a document','Camera unavailable. Allow camera access or choose an image.')
    $('snap').textContent = 'Retry camera'
  }
  $('snap').disabled = false
}

function raster(image,w,h,limit=Infinity) {
  if(w<2 || h<2) throw Error('Invalid dimensions')
  const ratio = Math.min(1,limit/Math.max(w,h))
  const target = surface(w*ratio,h*ratio)
  const {width,height} = target.canvas
  target.fillStyle = 'white'
  target.fillRect(0,0,width,height)
  target.drawImage(image,0,0,width,height)
  return target.canvas
}

function scan() {
  points = detect(preview)
  mode = 'Color'
  turns = 0
  const found = !!points
  points ||= full().map(p=>({x:.04+.92*p.x,y:.04+.92*p.y}))
  crop(found?'Check the outline or drag the corners to refine it.':'No clear boundary found. Drag the corners to fit the page.',found)
  stopCamera()
}

function recoverCapture(text) {
  stopCamera()
  imported = source = preview = points = null
  view.width = 1
  show('capture','Scan a document',text)
  $('snap').textContent = 'Retry camera'
  $('snap').disabled = $('open').disabled = false
}

$('snap').onclick = ()=>{
  if(!video.srcObject) return camera()
  try {
    source = raster(video,video.videoWidth,video.videoHeight)
    preview = raster(source,source.width,source.height,1500)
    scan()
  } catch { recoverCapture('Could not capture this frame. Retry the camera or choose an image.') }
}
$('restart').onclick = camera
$('open').onclick = ()=>input.click()
input.onchange = ()=>{ load(input.files[0]); input.value = '' }
window.ondragover = event=>event.preventDefault()
window.ondrop = event=>{
  event.preventDefault()
  if(screen==='capture') load(event.dataTransfer.files[0])
}
async function fileCanvas(file,limit) {
  const image = new Image(), url = URL.createObjectURL(file)
  try {
    image.decoding = 'async'
    await new Promise((resolve,reject)=>{
      image.onload = resolve
      image.onerror = reject
      image.src = url
    })
    const w = image.naturalWidth, h = image.naturalHeight
    const longest = Math.max(w,h)
    if(limit && longest>limit && typeof createImageBitmap==='function') {
      const resizeWidth = Math.max(2,Math.round(w*limit/longest))
      const resizeHeight = Math.max(2,Math.round(h*limit/longest))
      const bitmap = await createImageBitmap(file,{resizeWidth,resizeHeight,resizeQuality:'medium'}).catch(()=>null)
      if(bitmap) {
        try {
          if(bitmap.width===resizeWidth && bitmap.height===resizeHeight) return raster(bitmap,resizeWidth,resizeHeight)
        } finally { bitmap.close() }
      }
    }
    await image.decode()
    return raster(image,w,h,limit)
  } finally {
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

async function load(file) {
  if(!file || screen!=='capture') return
  const id = ++generation
  message('Opening image…')
  $('spinner').hidden = false
  $('snap').disabled = $('open').disabled = true
  stopCamera()
  video.hidden = $('empty').hidden = true
  try {
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    if(id!==generation) return
    const small = await fileCanvas(file,1500)
    if(id!==generation) return
    imported = file
    source = preview = small
    scan()
  } catch {
    if(id!==generation) return
    recoverCapture('Could not read the image. Try a smaller JPEG or PNG.')
  }
}

function crop(text,fit=false) {
  cropPixels = readPixels(preview)
  if(fit) fitEdges(cropPixels,points,[0,1,2,3])
  show('crop','Check the edges',text)
  sizeView(preview)
  outline()
}
function sizeView(image) {
  view.width = image.width
  view.height = image.height
  view.style.setProperty('--ratio',view.width/view.height)
}
function outline() {
  const {width:w,height:h} = view, unit = w/view.getBoundingClientRect().width
  ctx.drawImage(preview,0,0)
  ctx.beginPath()
  ctx.rect(0,0,w,h)
  const corners = points.map(p=>[p.x*(w-1),p.y*(h-1)])
  ctx.moveTo(...corners[0])
  corners.forEach(([x,y],i)=>{
    const [X,Y] = corners[(i+1)%4], curve = points[i].curve
    if(curve) for(let j=1;j<intervals;j++) {
      const t=j/intervals, d=curve.offsets[j]
      ctx.lineTo(x+(X-x)*t+d*curve.x*(w-1),y+(Y-y)*t+d*curve.y*(h-1))
    }
    ctx.lineTo(X,Y)
  })
  ctx.closePath()
  ctx.fillStyle = '#00191299'
  ctx.fill('evenodd')
  ctx.strokeStyle = '#001912aa'
  ctx.lineWidth = 4*unit
  ctx.stroke()
  ctx.strokeStyle = '#41f9b4'
  ctx.lineWidth = 2*unit
  ctx.stroke()
  ctx.fillStyle = 'white'
  for(const p of corners) {
    ctx.beginPath()
    ctx.arc(...p,8*unit,0,2*Math.PI)
    ctx.fill()
    ctx.stroke()
  }
}
$('reset').onclick = ()=>{ finishDrag(); points = full(); outline() }
let dragFrame = 0, pendingMove = null, dragPointer = null
const stage = $('stage'), pointers = new Map()
let zoom = 1, panX = 0, panY = 0, lastTap = null, tap = null
function resetZoom() {
  pointers.clear()
  tap = lastTap = null
  zoom = 1
  panX = panY = 0
  view.style.transform = ''
}
function moveImage(x,y,scale,dx=0,dy=0) {
  const rect = stage.getBoundingClientRect()
  const next = Math.max(1,Math.min(8,scale)), ratio = next/zoom
  const bound = (value,limit)=>Math.max(-limit,Math.min(limit,value))
  const mx = Math.max(0,(view.offsetWidth*next-rect.width)/2)
  const my = Math.max(0,(view.offsetHeight*next-rect.height)/2)
  panX = bound(panX*ratio+(x-rect.left-rect.width/2)*(1-ratio)+dx,mx)
  panY = bound(panY*ratio+(y-rect.top-rect.height/2)*(1-ratio)+dy,my)
  zoom = next
  view.style.transform = `translate(${panX}px,${panY}px) scale(${zoom})`
}
function gesture() {
  const [a,b=a] = pointers.values()
  return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}
}
stage.onpointerdown = e=>{
  if(screen!=='save' || e.button!==0 || pointers.size>=2) return
  stage.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
  tap = pointers.size===1 ? {x:e.clientX,y:e.clientY,time:e.timeStamp} : null
  if(!tap) lastTap = null
}
stage.onpointermove = e=>{
  if(!pointers.has(e.pointerId)) return
  if(tap && Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>8) tap = null
  const before = gesture()
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
  const after = gesture()
  moveImage(before.x,before.y,zoom*after.distance/before.distance,after.x-before.x,after.y-before.y)
}
stage.onpointerup = e=>{
  if(!pointers.delete(e.pointerId) || !tap || e.timeStamp-tap.time>300) return
  if(lastTap && tap.time-lastTap.time<350 && Math.hypot(tap.x-lastTap.x,tap.y-lastTap.y)<30) {
    moveImage(tap.x,tap.y,zoom>1 ? 1 : 2.5)
    lastTap = null
  } else lastTap = tap
}
stage.onpointercancel = stage.onlostpointercapture = e=>{
  if(pointers.delete(e.pointerId)) tap = lastTap = null
}
stage.addEventListener('wheel',e=>{
  if(screen!=='save') return
  e.preventDefault()
  const delta = e.deltaY*(e.deltaMode===1 ? 16 : e.deltaMode===2 ? stage.clientHeight : 1)
  moveImage(e.clientX,e.clientY,zoom*Math.exp(-delta*(e.ctrlKey ? .01 : .002)))
},{passive:false})
window.addEventListener('resize',()=>{
  if(screen==='crop') outline()
  if(screen==='save') moveImage(0,0,zoom)
})
view.onpointerdown = e=>{
  if(screen!=='crop' || drag!==-1) return
  const r = view.getBoundingClientRect()
  const distances = points.map(p=>Math.hypot(e.clientX-r.left-p.x*r.width,e.clientY-r.top-p.y*r.height))
  drag = distances.indexOf(Math.min(...distances))
  dragPointer = e.pointerId
  view.setPointerCapture(e.pointerId)
  view.onpointermove(e)
}
view.onpointermove = e=>{
  if(e.pointerId!==dragPointer) return
  pendingMove = e
  if(!dragFrame) dragFrame = requestAnimationFrame(updateDrag)
}
function updateDrag() {
  dragFrame = 0
  const e = pendingMove
  pendingMove = null
  if(!e || drag<0) return
  const r = view.getBoundingClientRect(), clamp = x=>Math.min(1,Math.max(0,x))
  const x = clamp((e.clientX-r.left)/r.width), y = clamp((e.clientY-r.top)/r.height)
  const next = points.slice()
  next[drag] = {...points[drag],x,y}
  if(!fitEdges(cropPixels,next,[drag,(drag+3)%4])) return
  points = next
  outline()
  lens.hidden = false
  lens.style.left = x>.5?'10px':'auto'
  lens.style.right = x>.5?'auto':'10px'
  const l = lens.getContext('2d'), side = 75*source.width/r.width
  l.fillStyle = '#142624'
  l.fillRect(0,0,180,180)
  l.drawImage(source,x*source.width-side/2,y*source.height-side/2,side,side,0,0,180,180)
  l.fillStyle = '#0cc582'
  l.fillRect(89,0,2,180)
  l.fillRect(0,89,180,2)
}
function finishDrag() {
  if(dragFrame) cancelAnimationFrame(dragFrame)
  dragFrame = 0
  dragPointer = pendingMove = null
  drag = -1
  lens.hidden = true
}
view.onpointerup = e=>{
  if(e.pointerId!==dragPointer) return
  if(dragFrame) cancelAnimationFrame(dragFrame)
  pendingMove = e
  updateDrag()
  finishDrag()
}
view.onpointercancel = view.onlostpointercapture = e=>{
  if(e.pointerId===dragPointer) finishDrag()
}
$('back').onclick = ()=>crop('Drag the corners to refine the outline.')
let turns = 0
const tools = $('save').children
function setPanel(active) {
  for(const button of tools) {
    const open = button===active
    button.setAttribute('aria-expanded',open)
    $(button.getAttribute('aria-controls')).hidden = !open
  }
}
for(const button of tools) button.onclick = ()=>setPanel(button.getAttribute('aria-expanded')==='true' ? null : button)
window.addEventListener('keydown',event=>{
  if(screen==='save' && event.key==='Escape') setPanel(null)
})
let rectified = null, filteredPreview = null, cropPixels = null
function render() {
  pendingShare = null
  message('Pinch or double-tap to zoom.')
  for(const button of filters) button.setAttribute('aria-pressed',button.textContent===mode)
  if(!rectified) {
    rectified = rectify(cropPixels,points)
    cropPixels = null
  }
  filteredPreview ??= filtered(rectified,mode)
  const image = rotated(filteredPreview,turns)
  if(view.width!==image.width || view.height!==image.height) sizeView(image)
  ctx.putImageData(image,0,0)
}
$('next').onclick = ()=>{
  show('save','Your scan','Pinch or double-tap to zoom.')
  render()
}
function rotate(step) {
  turns = (turns+step)%4
  resetZoom()
  render()
}
$('left').onclick = ()=>rotate(3)
$('right').onclick = ()=>rotate(1)
const filters = $('filters').children
for(const button of filters) button.onclick = ()=>{
  if(mode===button.textContent) return
  mode = button.textContent
  filteredPreview = null
  render()
}

let pendingShare = null

function canShare(file) {
  try { return !!navigator.share && !!navigator.canShare?.({files:[file]}) }
  catch { return false }
}

function downloadFile(file) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(link.href),60000)
  message('Download requested.')
}

async function exportFile(format) {
  message('Preparing full-resolution scan…')
  await new Promise(resolve=>setTimeout(resolve,40))
  const original = imported ? await fileCanvas(imported) : source
  const result = exportCanvas(original,points,mode,!!imported,turns)
  const {width,height} = result
  const jpeg = await new Promise(resolve=>result.toBlob(resolve,'image/jpeg',.95))
  result.width = 1
  if(!jpeg) throw Error('Encoding failed')
  const blob = format==='pdf'?pdf(jpeg,width,height):jpeg
  return new File([blob],`scan.${format}`,{type:blob.type})
}

async function shareScan(format) {
  const ready = pendingShare?.format===format ? pendingShare.file : null
  pendingShare = null
  document.querySelectorAll('button').forEach(b=>b.disabled=true)
  try {
    const file = ready || await exportFile(format)
    if(!canShare(file)) return downloadFile(file)
    if(!ready && !navigator.userActivation?.isActive) {
      pendingShare = {file,format}
      message(`Scan ready. Tap ${$(format).textContent} again to continue.`)
      return
    }
    try {
      await navigator.share({files:[file],title:'Paperlight scan'})
      message('Pinch or double-tap to zoom.')
    } catch(error) {
      if(error.name==='AbortError') message('Sharing canceled.')
      else downloadFile(file)
    }
  } catch { message('Export failed. Try a smaller image.') }
  finally { document.querySelectorAll('button').forEach(b=>b.disabled=false) }
}
for(const format of ['jpg','pdf']) {
  const type = format==='jpg' ? 'image/jpeg' : 'application/pdf'
  if(canShare(new File([' '],`scan.${format}`,{type}))) $(format).textContent = `Share ${format.toUpperCase()}`
  $(format).onclick = ()=>shareScan(format)
}
if('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(()=>{
    $('status').title = 'Offline installation unavailable.'
  })
}
window.onpagehide = ()=>{ generation++; stopCamera() }
window.onpageshow = e=>{ if(e.persisted && screen==='capture') camera() }
camera()
