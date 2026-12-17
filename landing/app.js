const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)]
const ic=k=>'<svg aria-hidden="true" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+paths[k]+'</svg>'
all('[data-i]').forEach(e=>e.outerHTML=ic(e.dataset.i))
const wave=[6,12,16,9,19,22,10,8,14,20,26,18,7,12,18,9,13,24,19,13,9,16,23,14,8,12,16,10]
$('#wave').innerHTML=wave.map((h,i)=>'<i style="height:'+h+'px;animation-delay:-'+i*.12+'s"></i>').join('')
const motion=$('.motion')
function setMotion(off){document.body.classList.toggle('paused',off);document.body.classList.toggle('motion-on',!off);motion.innerHTML=ic(off?'Play':'Pause');motion.setAttribute('aria-label',off?'Play animations':'Pause animations')}
setMotion(matchMedia('(prefers-reduced-motion:reduce)').matches)
motion.onclick=()=>setMotion(!document.body.classList.contains('paused'))
function menu(open){$('#nav').classList.toggle('open',open);$('#menu').setAttribute('aria-expanded',open);$('#menu').innerHTML=ic(open?'X':'Menu')}
$('#menu').onclick=()=>menu(!$('#nav').classList.contains('open'))
$('#nav').onclick=()=>menu(false)
document.addEventListener('keydown',e=>{if(e.key==='Escape')menu(false)})
const businesses=[
['CookingPot','Tiffin services','tiffin','weekday lunches','lunch',100,'Anita’s Tiffins','Skip tomorrow’s lunch, please.','Thursday lunch','Skipped','19 lunches',19,500],
['Milk','Milk delivery','milk delivery','daily milk delivery','litre',60,'Morning Dairy','Send one extra litre on Friday.','Friday delivery','2 litres','31 litres',31,0],
['Shirt','Laundry','laundry','weekly pickups','kg',80,'Fresh Fold','Move my pickup to Saturday.','Saturday pickup','11 am','12 kg',12,0],
['Droplets','Water supply','water delivery','weekly water delivery','can',50,'Blue Drop','Can I get two cans this week?','Saturday delivery','2 cans','5 cans',5,0],
['GraduationCap','Tuition classes','tuition','maths classes','class',400,'Neha’s Maths','Can we move Friday’s class to Sunday?','Sunday class','4 pm','8 classes',8,0]]
let index=0,step=0,customer=false
const fact=(a,b)=>'<div class="fact"><span>'+a+'</span><b>'+b+'</b></div>'
const cash=n=>'₹'+n.toLocaleString('en-IN')
function steps(){
const [icon,title,category,plan,unit,rate,name,change,day,task,total,count,advance]=businesses[index]
let bill=rate*count
return [
[icon,customer?'Choose your plan':'Set up your plans',customer?'Open the business link or scan its QR. Choose a plan, review the price and confirm your start date.':'Describe your service in Hindi or English. Review the suggested schedule, rates and cutoff rules, then connect your business number.',customer?'I’d like to start '+plan+' next week.':'I offer '+plan+' at '+cash(rate)+' per '+unit+'. Bill every month.',name,[['Rate',cash(rate)+' / '+unit],['Billing','Monthly'],['Plan','Ready to review']]],
['MessageCircle',customer?'Change it in WhatsApp':'Take requests on WhatsApp',customer?'Send a voice note or text. Check the exact date and quantity before a change goes through.':'Share a subscription link or QR. Customers can join, pause or change a plan in your chat. Approve exceptions yourself.',change,'Change request',[['Plan',title],['New schedule',day],['Status','Awaiting approval']]],
['CalendarCheck',customer?'Check what you received':'Give your team the right list',customer?'See the agreed schedule. Report anything missing in the same conversation and the business can correct your bill.':'Once approved, each change updates the day’s tasks. The owner can review missing items before they appear on a bill.','What’s on my schedule this week?','Updated schedule',[['Service',name],['Next change',day],['Confirmed',task]]],
['ReceiptText',customer?'See how the bill adds up':'Collect the right amount',customer?'Check the dates and charges, question a line or pay with a Paytm link. The business gets a receipt when payment is verified.':'Review the itemised bill, include verified advances and share a Paytm link. Match each successful payment to the correct invoice.','Can you explain this month’s bill?','Monthly statement',[[total,cash(bill)],['Advance paid',cash(advance)],['Balance due',cash(bill-advance)]]]]
}
function example(j){const [icon,,,quote,name,details]=steps()[j];return '<div class="example"><div class="note"><b>'+ic('AudioLines')+(j===0&&!customer?'Merchant voice note':'Customer message')+'</b>“'+quote+'”</div><div class="connector"><img src="mark.svg" alt="Hisaab AI"></div><div class="sheet"><h3>'+ic(icon)+name+'</h3>'+details.map(row=>fact(...row)).join('')+'</div></div>'}
function render(){
$('#choices').innerHTML=businesses.map(([i,n],j)=>'<button data-case="'+j+'" aria-pressed="'+(index===j)+'">'+ic(i)+n+'</button>').join('')
$('#howtitle').textContent=customer?'Your plan, in your own words.':'From first chat to final payment.'
$('#howdesc').textContent='Follow a '+businesses[index][2]+' subscription through a typical week.'
$('#steps').innerHTML=steps().map(([i,t,d],j)=>'<button data-step="'+j+'" aria-expanded="'+(step===j)+'">'+ic(i)+'<div><h3>'+t+'</h3>'+(step===j?'<p>'+d+'</p>':'')+'</div>'+ic('ChevronDown')+'</button>').join('')
$('#drawing').innerHTML=example(step)
}
$('#steps').onclick=e=>{let b=e.target.closest('button');if(!b)return;step=+b.dataset.step;render();$('#steps button[aria-expanded=true]').focus({preventScroll:true})}
$('#choices').onclick=e=>{let b=e.target.closest('button');if(!b)return;index=+b.dataset.case;step=0;render();$('#businesses').scrollIntoView()}
all('[data-role]').forEach(b=>b.onclick=()=>{
 customer=b.dataset.role==='customer';all('[data-role]').forEach(a=>a.setAttribute('aria-pressed',a===b))
 $('#line1').textContent=customer?'Your plans,':'Turn chats into'
 $('#line2').textContent=customer?'in one chat.':'subscriptions.'
 $('#pitch').textContent=customer?'Sign up, skip a delivery or check your bill in WhatsApp. Send a voice note in your own words and pay with a Paytm link.':'Run your subscription business on WhatsApp. Hisaab AI handles sign-ups, delivery changes and Paytm payments in one place.'
 $('#ctatitle').textContent=customer?'Ready to try a subscription?':'What would your first plan look like?'
 $('#ctatext').textContent=customer?'Explore a sample plan without sharing your number.':'Preview a subscription with your own prices and delivery rules.'
 all('[data-setup]').forEach(el=>el.textContent=customer?'Try a plan':'Create a plan')
 $('#request').textContent=customer?'Can I skip lunch tomorrow?':'Bhaiya, kal lunch skip karna.'
 step=0;render()
})
render()
const qa=[
['Do I need a website or a new app?','The proposed service works through a merchant’s connected WhatsApp Business number and a Hisaab dashboard. Customers join via a link or QR and use WhatsApp for everyday changes. This preview runs entirely in your browser.'],
['Can I keep my existing WhatsApp number?','Eligible WhatsApp Business accounts can connect through a supported coexistence setup. Otherwise, the business would need a dedicated number. Customers opt in to updates. Hisaab doesn’t need access to personal chats.'],
['What if Hisaab misunderstands a message?','A change starts as a draft. The customer checks the date, quantity and price. If the request breaks a cutoff rule or is still unclear, it goes to the merchant. Corrections keep a record of the earlier decision.'],
['What if an order is missing?','The recipient can report a shortage. The merchant checks the handover, then sends a replacement or adjusts the bill. A rider’s delivery update stays separate from the recipient’s confirmation.'],
['Can someone else pay for the subscription?','Yes, in the proposed design the recipient and payer can be different people. For example, a student confirms meals and an authorised parent receives the bill. A unique payment reference keeps the payment tied to the right subscription.'],
['Does a subscription automatically debit my account?','No. These examples use a Paytm payment link after the customer reviews the bill. Prepaid packs could use meal credits instead. Automatic debits would require a separate authorisation.'],
['Is Hisaab AI available to use today?','This is an independent hackathon prototype. You can preview a plan and try the order flow here. Messages, approvals and payments are simulated. No real account is created, and no money moves.']]
$('#questions').innerHTML=qa.map(([q,a])=>'<details><summary>'+q+ic('ChevronDown')+'</summary><p>'+a+'</p></details>').join('')
const mini=arr=>'<div class="mini">'+arr.map(([a,b])=>'<button data-op="'+a+'">'+b+'</button>').join('')+'</div>'
let qty=1,stage='ask'
function demo(){
const approved=!['ask','review'].includes(stage), dispute=stage==='missing', bill=['bill','fixed','paid'].includes(stage),n=stage==='fixed'?1:qty
const states={
ask:['Friday ko do bhejna.','You already have one lunch. Do you want two total or two extra?',[['two','2 total'],['three','2 extra']],'Needs clarification','The original order stays in place until Riya confirms the quantity.',[]],
review:['I’d like '+qty+' lunches in total.','That’s '+cash(qty*100)+' for Friday. Waiting for Anita to accept.',[['ask','Edit request']],'Awaiting approval','Riya requested '+qty+' lunches instead of one.',[['accepted','Accept order'],['ask','Ask again']]],
accepted:['Thanks!','Anita accepted '+qty+' lunches. The kitchen list is updated.',[],'Ready to pack','The kitchen has 47 other lunches to make. Pack '+qty+' for Riya.',[['packed','Mark packed']]],
packed:['Is my lunch on its way?','Your '+qty+' lunches are with the rider.',[],'Out for delivery','Rider task · Hand over '+qty+' lunches to Riya.',[['arrived','Rider marks delivered']]],
arrived:['I got the delivery.','Did you receive all '+qty+' lunches?',[['bill','Received all '+qty],['missing','Only 1 arrived']],'Awaiting confirmation','The rider reported delivery. Riya can still flag an issue.',[]],
missing:['Sirf ek aaya hai.','Sorry about that. Your bill is on hold while Anita checks with the rider.',[],'Disputed','Riya received one lunch. Adjust the bill or replace the missing '+(qty-1)+'.',[['fixed','Bill only 1'],['resend','Send replacement']]],
resend:['When will the rest arrive?','The rider is bringing the missing '+(qty-1)+'. No extra charge.',[],'Replacement sent','Send the remaining lunches under the same order.',[['arrived','Rider marks delivered']]],
bill:['All received, thank you!','Friday’s bill · '+qty+' lunches × ₹100 = '+cash(qty*100)+'.',[['paid','Simulate Paytm payment']],'Ready for payment','The customer confirmed the full delivery. The payment link is ready.',[]],
fixed:['I received just one.','Anita corrected the bill. You’ll pay for one lunch only.',[['paid','Simulate Paytm payment']],'Corrected bill','Original order · '+qty+' lunches. Charge for 1. The missing items are excluded.',[]],
paid:['Payment sent.','Payment verified. Thank you, Riya! Your Friday balance is ₹0.',[],'Paid · Test receipt F18','The transaction matched this bill. A duplicate notification cannot add a second credit.',[['ask','Try again']]]}
const [question,answer,actions,state,hint,ops]=states[stage]
$('#msgs').innerHTML='<div class="msg out">'+(stage==='ask'?ic('AudioLines')+' &nbsp;':'')+question+'</div><div class="msg">'+answer+'</div>'+mini(actions)
$('#metrics').innerHTML=[['Prep list',47+(approved?qty:1)],['Riya’s order',approved?qty:1],['Billable',bill?cash(100*(stage==='paid'?paid:n)):'₹0']].map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')
$('#ops').innerHTML=fact('Friday lunch',state)+fact('Balance',stage==='paid'?'₹0':bill?cash(n*100):dispute?'On hold':'Pending')+'<p class="hint">'+hint+'</p>'+mini(ops)
}
let paid=0
function reset(){stage='ask';qty=1;paid=0;demo()}
$('.desk').onclick=e=>{
 let b=e.target.closest('[data-op]');if(!b)return
 let a=b.dataset.op
 if(a==='two'||a==='three'){qty=a==='two'?2:3;stage='review'}
 else if(a==='ask'){reset();return}
 else{if(a==='paid')paid=stage==='fixed'?1:qty;stage=a}
 demo()
 if(matchMedia('(max-width:820px)').matches){const t=$('.desk .mini button');if(t){let r=t.getBoundingClientRect();if(r.top<0||r.bottom>innerHeight)t.scrollIntoView({block:'center'})}}
}
$('#restart').onclick=reset;demo()
const modal=$('#modal'),content=$('#modalcontent')
let timer,j,running
function showModal(){menu(false);if(!modal.open)modal.showModal();modal.scrollTop=0}
$('#close').onclick=()=>modal.close()
modal.onclose=()=>clearTimeout(timer)
modal.onclick=e=>{if(e.target===modal){const b=modal.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)modal.close()}}
function tour(){
clearTimeout(timer)
content.innerHTML='<div class="tag">Product tour · '+(j+1)+' of 4</div><h2>'+steps()[j][1]+'</h2><div class="drawing">'+example(j)+'</div><p class="tourcopy">'+steps()[j][2]+'</p>'+mini([['next',j===3?'Finish':'Next'],...(j>0?[['back','Previous']]:[]),...(j<3?[['play',running?'Pause':'Play']]:[])])
showModal()
content.querySelectorAll('button').forEach(b=>b.onclick=()=>{if(b.dataset.op==='play')running=!running;else j+=b.dataset.op==='back'?-1:1;if(j>3){modal.close();return}tour()})
if(running&&j<3)timer=setTimeout(()=>{j++;tour()},5700)
}
$('#tour').onclick=()=>{j=0;running=!document.body.classList.contains('paused');tour()}
function setup(){
const [icon,title,cat,plan,unit,rate,name]=businesses[index]
if(customer){
 content.innerHTML='<div class="tag">Sample subscription</div><h2>'+name+'</h2><div class="receipt">'+fact('Service',plan)+fact('Price',cash(rate)+' / '+unit)+fact('Billing','Monthly')+'</div><p class="hint">No payment or messages will be sent.</p><button class="btn primary">Confirm demo subscription</button>'
 content.querySelector('button').onclick=()=>{content.innerHTML='<h2>Demo plan confirmed.</h2><p class="tourcopy">'+name+' · '+plan+'. In a live subscription you could now manage changes through WhatsApp.</p><button class="btn primary">Try an order change</button>';content.querySelector('button').onclick=()=>{modal.close();$('#demo').scrollIntoView()}}
}else{
content.innerHTML='<h2>Create a sample plan</h2><p class="hint">Preview your offer. Nothing is saved or sent.</p><form><label>Business name<input name="shop" required pattern=".*[^ ].*" maxlength="50"></label><label>Business type<select name="type">'+businesses.map((row,i)=>'<option value="'+i+'">'+row[1]+'</option>').join('')+'</select></label><label><span id="ratelabel"></span><input name="rate" type="number" min="1" max="999999" required></label><label>Schedule<select name="days"><option>Weekdays</option><option>Daily</option><option>Every Monday</option><option>Weekends</option></select></label><label>Change cutoff<select name="cutoff"><option>9 am on the day</option><option>6 pm the day before</option><option>Owner approval</option></select></label><button class="btn primary">Preview plan</button></form>'
const form=content.querySelector('form'),f=form.elements
function rates(){const row=businesses[+f.type.value];$('#ratelabel').textContent='Price per '+row[4]+' (₹)';f.rate.value=row[5];if(!f.shop.value||businesses.some(b=>b[6]===f.shop.value))f.shop.value=row[6]}
f.type.value=index;f.type.onchange=rates;rates()
form.onsubmit=e=>{e.preventDefault();const preview=document.createElement('div');preview.innerHTML='<h2>Your subscription preview</h2><div class="receipt"><h3></h3>'+fact('Service',businesses[+f.type.value][1])+fact('Rate',cash(+f.rate.value)+' / '+businesses[+f.type.value][4])+fact('Schedule',f.days.value)+fact('Changes by',f.cutoff.value)+fact('Billing','Monthly · Paytm link')+'</div><p class="hint">In the full service, you’d connect your business number, check these rules and share an invite link or QR with customers.</p>'+mini([['edit','Edit plan'],['done','Done']]);preview.querySelector('h3').textContent=f.shop.value;[...content.children].forEach(el=>el.style.display='none');content.append(preview);preview.querySelector('[data-op=edit]').onclick=()=>{preview.remove();[...content.children].forEach(el=>el.style.display='')};preview.querySelector('[data-op=done]').onclick=()=>modal.close();modal.scrollTop=0}
}
showModal()
}
all('[data-setup]').forEach(el=>el.onclick=setup)
