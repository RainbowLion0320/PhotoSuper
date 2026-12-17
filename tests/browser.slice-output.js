async page=>{
 const tab=await page.context().newPage()
 const results=[]
 try{
   await tab.goto('http://127.0.0.1:TEST_PORT/index.html')
   for(const width of [1536,1171,390]){
     await tab.setViewportSize({width,height:Math.ceil(width*2/3)})
     const stats=await tab.evaluate(()=>{
       const all=[...document.querySelectorAll('main>*')]
       const rects=all.map(el=>el.getBoundingClientRect())
       const images=[...document.images]
       const error=Math.max(...rects.map((r,i)=>Math.abs(r.left-innerWidth*(i%3)/3)+Math.abs(r.top-innerWidth*Math.floor(i/3)/3)))
       const link=document.querySelector('a')
       return {count:images.filter(a=>a.complete&&a.naturalWidth===512).length,error,
         text:all[5].innerText,link:link.href,alt:images[0].alt,overflow:all[5].scrollHeight>all[5].clientHeight+1}
     })
     if(stats.count!==5||stats.error>.1||stats.overflow||!stats.text.includes('Open Studio')||stats.alt!=='Dolomiti · 云海'||stats.link!=='https://example.org/path?a=4&b=3')throw Error(JSON.stringify(stats))
     if(width===390)await tab.screenshot({path:'output/playwright/slices-mobile.png'})
     results.push([width,stats.error])
   }
 }finally{
   await tab.request.get('http://127.0.0.1:TEST_PORT/done')
   await tab.close()
 }
 return results
}
