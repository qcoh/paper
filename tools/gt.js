
let detected, uploading = false
const coordinates = corners=>corners ? corners.map(({x,y})=>[x,y]) : null
const submitGT = $('submitGT')
submitGT.style.gridColumn = '1 / -1'
submitGT.onclick = async()=>{
  if(uploading || screen!=='save') return
  if(!confirm('Upload the full uncropped image and corner coordinates to the test dataset?')) return
  const id = generation, corners = coordinates(points), initial = detected
  uploading = submitGT.disabled = true
  message('Uploading…')
  try {
    const image = imported ? await fileCanvas(imported) : source
    const jpeg = await new Promise(resolve=>image.toBlob(resolve,'image/jpeg',.98))
    if(!jpeg) throw new Error()
    const response = await fetch('./upload',{
      method:'POST', body:jpeg, redirect:'error',
      headers:{'X-Annotation':JSON.stringify({width:image.width,height:image.height,corners,detected:initial})}
    })
    if(response.status!==201) throw new Error()
    if(id===generation) message('Test image submitted.')
  } catch {
    if(id===generation) message('Upload failed. Try again.')
  } finally {
    uploading = submitGT.disabled = false
  }
}
