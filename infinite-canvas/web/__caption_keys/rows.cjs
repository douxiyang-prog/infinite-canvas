const {chromium}=require(process.env.LOCALAPPDATA+'/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright')
const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1780,height:990}});
page.setDefaultTimeout(5000)
let errors=[]
page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,220))})
try{
await page.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:5198/')?r.continue():r.fulfill({json:{loggedIn:false}}))
await page.goto('http://127.0.0.1:5198/__caption_keys/?mixed')
await page.waitForSelector('.editor-ruler',{timeout:15000})
await page.waitForTimeout(250)
const press=async key=>{await page.keyboard.press(key);await page.waitForTimeout(110)}
const blocks=page.locator('.editor-caption-block'),selected=page.locator('.editor-caption-block-selected'),lanes=page.locator('.editor-caption-lane')
const count=async (n,sel)=>{assert.equal(await blocks.count(),n);if(sel!=null)assert.equal(await selected.count(),sel)}
const log=async()=>console.log(await blocks.evaluateAll(bs=>bs.map(b=>[b.innerText,b.style.left,b.style.width,b.className.includes('selected')])))
const videos=page.locator('[data-timeline-clip]')
const vis=async n=>assert.equal(await videos.count(),n)
const pick=async (label,plus=false)=>{await page.locator('.editor-caption-block[title="'+label+'"]').first().click({modifiers:plus?['Shift']:[],position:{x:20,y:17}});await page.waitForTimeout(120)}
const headers=page.locator('.editor-track-header')
const rows=page.locator('.editor-timeline-lane')
const head=id=>headers.filter({has:page.getByText(id,{exact:true})}).first()
const row=async id=>rows.nth(await headers.evaluateAll((els,id)=>els.findIndex(e=>e.innerText.includes(id)),id))
const clickHead=async id=>{await head(id).click({position:{x:26,y:6}});await page.waitForTimeout(55)}
const blank=async id=>{await (await row(id)).click({position:{x:500,y:25}});await page.waitForTimeout(55)}
const check=async(id,captionCount=0,clipCount=0)=>{
 const expected=id?[id]:[]
 const actual=await page.evaluate(()=>{
  const heads=[...document.querySelectorAll('.editor-track-header')]
  const name=idx=>heads[idx].innerText.match(/(?:V|A|C)\d+/)?.[0]
  const selected=(selector,cls)=>[...document.querySelectorAll(selector)].flatMap((e,i)=>e.classList.contains(cls)?[name(i)]:[])
  return [selected('.editor-track-header','editor-track-header-selected'),selected('.editor-timeline-lane','editor-timeline-lane-selected')]
 })
 assert.deepEqual(actual,[expected,expected])
 assert.equal(await selected.count(),captionCount)
 assert.equal(await page.locator('.editor-timeline-clip-selected').count(),clipCount)
}
const color=async id=>(await row(id)).evaluate(el=>{const s=getComputedStyle(el);return [s.backgroundColor,s.boxShadow]})
await count(3,0);await vis(1)
console.log('headers:',await headers.allInnerTexts())
await check()
const idle=await color('C2')
await clickHead('C2');await check('C2')
const active=await color('C2')
assert.notDeepEqual(idle,active)
await clickHead('C1');await check('C1')
await clickHead('V1');await check('V1')
assert.deepEqual(await color('V1'),active)
await clickHead('A1');await check('A1')
await clickHead('C2');await check('C2')
await blank('C1');await check()
assert.deepEqual(await color('C2'),idle)
console.log('exclusive headers, empty lanes, selection color:',idle,active)
await press('t');await check(null,1)
assert.equal(await (await row('C2')).locator('.editor-caption-block-selected').count(),1)
await press('Control+z');await count(3,0);await check()
console.log('T still inserts at C2 after blank C1')
await clickHead('C2');await blank('V1');await check()
await clickHead('C1');await blank('A1');await check()
await clickHead('A1');await blank('C1');await check()
await clickHead('C2');await pick('a line');await check(null,1)
await page.locator('.editor-ruler').click({position:{x:45,y:12}})
await check(null,1);await press('s');await count(4,1);await press('Control+z')
await clickHead('V1');await pick('alpha.png');await check(null,1)
await blank('C2');await check()
await clickHead('C2');await videos.first().click({position:{x:57,y:19}});await check(null,0,1)
await blank('C2');await check()
console.log('caption, video, ruler, split, audio blanks verified')
await clickHead('C2')
const controls=head('C1').locator('button.editor-track-visibility')
for(const index of [0,0,1,1,2]){
 await controls.nth(index).click()
 await check('C2')
}
await page.mouse.click(8,12);await page.waitForTimeout(255)
await check('C2')
await clickHead('C2');await check('C2')
await press('Escape');await check()
console.log('lock, visibility, menu, repeated selection and escape verified')
await clickHead('C2')
const from=await (await row('C2')).boundingBox()
await page.mouse.move(from.x+180,from.y+27)
await page.mouse.down()
await page.mouse.move(from.x+40,from.y+83,{steps:6})
await page.mouse.up();await page.waitForTimeout(150)
await check(null,2)
await blank('A1');await check()
console.log('marquee passed')
await clickHead('C2')
await press('Shift+t');await check()
await clickHead('C4');await check('C4')
await press('t');await check(null,1)
await press('Control+z');await check()
console.log('new lanes verified')
assert.deepEqual(errors,[])
} catch(e) {console.log(await page.locator('body').innerText().then(s=>s.slice(-520)));throw e}
finally{await browser.close()}})()
