'use strict';
const $=q=>document.querySelector(q),eur=n=>new Intl.NumberFormat('pt-PT',{style:'currency',currency:'EUR'}).format(n),num=x=>Number(String(x??0).replace(',','.'))||0;
let state;try{state=JSON.parse(localStorage.getItem('meusalario_v1')||'{}')}catch{state={}}state.settings={base:'1350',seniority:'0',shift:'5',marital:'0',depend:'1',youth:'false',youthYear:'1',...state.settings};state.days=state.days||{};state.suggestions=state.suggestions||{};if(!state.settings.interfaceTheme)state.settings.interfaceTheme=state.settings.darkMode==='true'?'dark':'modern';if(state.settings.senior!==undefined&&state.settings.seniority==='0')state.settings.seniority=String(num(state.settings.senior)/42.81);
let rules,tab='home',month=new Date(),annualMode='elapsed';month.setDate(1);const save=()=>localStorage.setItem('meusalario_v1',JSON.stringify(state)),key=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`,mk=(y,m)=>`${y}-${String(m).padStart(2,'0')}`,weekday=d=>(d.getDay()+6)%7+1;
function rest(d){const s=+state.settings.shift,w=weekday(d);return s===5?w===2||w===3:s===4?w===4||w===5:w===6||w===7}
const schedule=d=>rules.schedules.find(x=>x.shift===+state.settings.shift&&x.weekday===weekday(d)),clock=h=>`${String(Math.floor(h)%24).padStart(2,'0')}:${String(Math.round(h%1*60)).padStart(2,'0')}`;
function hval(v){if(!/^\d\d:\d\d$/.test(v||''))return NaN;let [h,m]=v.split(':').map(Number);return h<24&&m<60?h+m/60:NaN}const night=t=>{const h=((t%24)+24)%24;return h>=22||h<7};
function nightSegments(start,duration,breakStart,breakEnd){let n=0;for(let t=0;t<duration-1e-8;t+=.25){const size=Math.min(.25,duration-t),mid=t+size/2;if(mid>=breakStart&&mid<breakEnd)continue;if(night(start+mid))n+=size}return n}
function dayEntries(k){const old=state.days[k];if(!old)return [];if(Array.isArray(old))return old;if(Array.isArray(old.entries))return old.entries;return old.status&&old.status!=='Normal'?[old]:[]}
function baseEntry(k){return dayEntries(k).find(e=>['Falta','Férias','FHD','Falta com retribuição'].includes(e.status))||{status:'Normal'}}
function supplements(k){return dayEntries(k).filter(e=>e.status==='Trabalho suplementar')}
function paidAbsenceWindow(d,e){
 const sh=schedule(d);if(!sh||rest(d)||e.status!=='Falta com retribuição')return null;
 if(e.absenceScope!=='Horas')return [sh.start,sh.end];
 let start=hval(e.absenceStart),duration=num(e.absenceDuration);
 if(!Number.isFinite(start)||duration<=0)return null;
 if(start<sh.start&&sh.start>=19&&start<12)start+=24;
 return [Math.max(sh.start,start),Math.min(sh.end,start+duration)];
}
function regular(d,e){let sh=schedule(d);if(!sh||rest(d)||rules.holidays[key(d)]||['Falta','Férias'].includes(e.status))return 0;let begin=sh.start;if(e.status==='FHD'){let v=hval(e.arrival);if(Number.isFinite(v)){if(v<begin&&begin>=19&&v<12)v+=24;begin=Math.max(begin,v)}}let n=0;for(let t=begin;t<sh.end-1e-8;t+=.25){let x=new Date(d);if(t>=24)x.setDate(x.getDate()+1);if(night(t)&&!rules.holidays[key(x)]){const paid=paidAbsenceWindow(d,e),mid=t+Math.min(.25,sh.end-t)/2;if(!paid||mid<paid[0]||mid>=paid[1])n+=Math.min(.25,sh.end-t)}}if(sh.end>24){let x=new Date(d);x.setDate(x.getDate()+1);if(!rules.holidays[key(x)])n-=Math.min(.5,Math.max(0,sh.end-Math.max(begin,24)),n)}return Math.max(0,Math.min(n,sh.night||0))}
function supplement(d,e,rate){if(e.status!=='Trabalho suplementar')return {pay:0,bank:0,night:0};let start=hval(e.extraStart),duration=num(e.duration);if(!Number.isFinite(start)||duration<=0||duration>24)return {pay:0,bank:0,night:0};let onRest=rest(d),breakStart=Infinity,breakEnd=Infinity;if(onRest&&e.breakPunch===true){breakStart=+state.settings.shift>=4?Math.max(0,duration-.5):Math.max(0,(duration-.5)/2);breakEnd=breakStart+.5}let pay=0,n=0,worked=0;for(let t=0;t<duration-1e-8;t+=.25){const size=Math.min(.25,duration-t),mid=t+size/2;if(mid>=breakStart&&mid<breakEnd)continue;const elapsed=worked;let mult=onRest?(+state.settings.shift>=4?(elapsed<1?2.2:1.925):1.7):(1.425+(night(start+mid)?.5:0));pay+=size*mult*rate;worked+=size;if(night(start+mid))n+=size}return {pay:e.payment==='Banco de horas'?0:pay,bank:e.payment==='Banco de horas'?worked:0,night:n}}
function irsFor(gross){let s=state.settings,bracket=rules.tax[+s.marital===1?1:0][0];for(const r of rules.tax[+s.marital===1?1:0])if(gross>=r[0])bracket=r;let tr=bracket[2];if(+s.depend>=3&&tr>0)tr-=.01;const deduction=bracket[3]===1?bracket[4]*(bracket[5]-gross):bracket[5],dep=bracket[+s.marital===1?6:+s.marital===2?7:6];return Math.round(Math.max(0,gross*tr-deduction-num(s.depend)*dep)*100)/100}
function youthFactor(){if(state.settings.youth!=='true')return 0;const year=+state.settings.youthYear;return year===1?1:year<=4?.75:year<=7?.5:.25}
function taxAfterYouth(regularTax,gross){if(state.settings.youth!=='true')return regularTax;const fraction=youthFactor(); // Provisional withholding: annual 55 IAS cap is not tracked across pay periods.
 const IAS2026=537.13,monthlyCap=55*IAS2026/14;return Math.max(0,regularTax*(1-fraction*Math.min(1,monthlyCap/Math.max(1,gross))))}
// Dated compensation changes; earlier periods retain their original settings.
state.salaryHistory=Array.isArray(state.salaryHistory)?state.salaryHistory:[];
state.salaryBaseline=state.salaryBaseline||{base:state.settings.base,shift:state.settings.shift,seniority:state.settings.seniority};
const baselineSalarySettings=state.salaryBaseline;
function profileAt(day){
 const iso=typeof day==='string'?day:key(day);
 const changes=state.salaryHistory.filter(x=>x.date<=iso).sort((a,b)=>a.date.localeCompare(b.date));
 return {...baselineSalarySettings,...(changes.length?changes[changes.length-1]:{})};
}
function addSalaryChange(date,base,shift,seniority){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T12:00:00'))||!(num(base)>0)||![1,2,4,5].includes(+shift)||![0,1,2,3,4].includes(+seniority))return false;
 state.salaryHistory=state.salaryHistory.filter(x=>x.date!==date);
 state.salaryHistory.push({date,base:String(base),shift:String(shift),seniority:String(seniority)});
 state.salaryHistory.sort((a,b)=>a.date.localeCompare(b.date));save();return true;
}
function baseMonth(y,m){
 const original=state.settings;
 try{
 const monthly=profileAt(`${y}-${String(m).padStart(2,'0')}-01`);
 state.settings=monthly;
 const base=num(monthly.base),seniority=num(monthly.seniority)*42.81;
 let regularHours=0,nightPay=0,extra=0,extraNight=0,bank=0,absence=0,absenceHours=0,scheduledHours=0,shiftDed=0;
 let d=new Date(y,m-2,16),end=new Date(y,m-1,15);
 const monthlyShiftPay=(base+seniority)*.1,premium=+monthly.shift===4?125:0;
 for(;d<=end;d.setDate(d.getDate()+1)){
  const p=profileAt(d);state.settings=p;
  const div=+p.shift<=2?40:+p.shift===4?37.5:33,rate=(num(p.base)+num(p.seniority)*42.81)*12/(div*52);
  const k=key(d),e=baseEntry(k),sh=schedule(d),nh=regular(d,e);
  regularHours+=nh;nightPay+=nh*rate*.5;
  if(!rest(d)&&sh?.total>0&&!rules.holidays[k]){
   scheduledHours+=sh.total;
   if(e.status==='Falta'){absenceHours+=sh.total;absence+=sh.total*rate;}
  }
  for(const entry of supplements(k)){
   const x=supplement(d,entry,rate);extra+=x.pay;extraNight+=x.night;bank+=x.bank;
  }
 }
 state.settings=monthly;
 shiftDed=scheduledHours?monthlyShiftPay*absenceHours/scheduledHours:0;
 const suggestions=Math.max(0,Math.min(5,num(state.suggestions[mk(y,m)]))),suggestionPay=suggestions*30;
 const gross=Math.max(0,base+seniority+monthlyShiftPay+premium+nightPay+extra+suggestionPay-absence-shiftDed);
 return {base,seniority,shiftPay:monthlyShiftPay,premium,regularHours,extraNight,nightPay,extra,bank,absenceHours,absence,shiftDed,suggestions,suggestionPay,gross};
 }finally{state.settings=original;}
}
function calc(y=month.getFullYear(),m=month.getMonth()+1){let c=baseMonth(y,m),subsidy=0;if(m===7||m===11){let total=0;for(let i=1;i<=3;i++){const d=new Date(y,m-1-i,1);total+=baseMonth(d.getFullYear(),d.getMonth()+1).gross}subsidy=total/3}const gross=c.gross+subsidy,ss=Math.round(gross*.11*100)/100;let irs=taxAfterYouth(irsFor(c.gross),c.gross)+(subsidy>0?taxAfterYouth(irsFor(subsidy),subsidy):0);irs=Math.round(irs*100)/100;return {...c,subsidy,gross,ss,irs,net:gross-ss-irs}}
const row=(a,b)=>`<div class="row"><span>${a}</span><strong>${b}</strong></div>`,monthBar=()=>`<div class="month"><button data-move="-1">‹</button><b>${month.toLocaleDateString('pt-PT',{month:'long',year:'numeric'})}</b><button data-move="1">›</button></div>`;
function home(){const c=calc();return `${monthBar()}<div class="card hero"><div class="muted">SALÁRIO LÍQUIDO</div><div class="big">${eur(c.net)}</div>${row('Bruto',eur(c.gross))}${row('Descontos',eur(c.ss+c.irs))}</div><div class="grid"><div class="card"><span class="muted">🌙 Noturnas totais</span><div class="metric">${(c.regularHours+c.extraNight).toFixed(2)} h</div></div><div class="card"><span class="muted">⏱ Suplementar</span><div class="metric">${eur(c.extra)}</div></div></div><div class="card"><b>Período de cálculo</b><p>16 do mês anterior a 15 deste mês</p>${row('Banco de horas',c.bank.toFixed(2)+' h')}${row('Sugestões',eur(c.suggestionPay))}${row('Turno',state.settings.shift)}</div><button class="primary" data-tab="calendar">Abrir calendário</button>`}
function dailyDetails(){
 const y=month.getFullYear(),m=month.getMonth()+1,s=state.settings,div=+s.shift<=2?40:+s.shift===4?37.5:33;
 const rate=(num(s.base)+num(s.seniority)*42.81)*12/(div*52),rows=[];
 let d=new Date(y,m-2,16),end=new Date(y,m-1,15);
 for(;d<=end;d.setDate(d.getDate()+1)){
  const k=key(d),entry=baseEntry(k),sh=schedule(d),nh=regular(d,entry);
  let extra=0,extraNight=0,bank=0;
  for(const e of supplements(k)){const x=supplement(d,e,rate);extra+=x.pay;extraNight+=x.night;bank+=x.bank}
  const absence=entry.status==='Falta'&&!rest(d)&&sh?.total>0&&!rules.holidays[k]?sh.total:0;
  const paid=entry.status==='Falta com retribuição';
  if(nh||extra||extraNight||bank||absence||paid||entry.status==='FHD'||entry.status==='Férias'){
   const label=d.toLocaleDateString('pt-PT',{day:'2-digit',month:'2-digit'});
   const lines=[`Noturnas regulares: ${nh.toFixed(2)} h (${eur(nh*rate*.5)})`,`Noturnas suplementares: ${extraNight.toFixed(2)} h`,`Suplementar pago: ${eur(extra)}`,`Banco de horas: ${bank.toFixed(2)} h`];
   if(absence)lines.push(`Falta: ${absence.toFixed(2)} h (−${eur(absence*rate)} de base)`);
   if(paid)lines.push('Falta com retribuição: mantém base, sem suplemento noturno nas horas de ausência');
   if(entry.status==='FHD')lines.push('FHD: entrada '+(entry.arrival||'?'));
   if(entry.status==='Férias')lines.push('Férias: dia completo');
   rows.push(`<details style="border-bottom:1px solid #dde5ee;padding:10px 0"><summary style="cursor:pointer;font-weight:650">${label} · ${nh.toFixed(2)} h noturnas · ${eur(extra)} extras</summary><div style="padding:10px 0;line-height:1.8;font-size:13px">${lines.join('<br>')}</div></details>`);
  }
 }
 return `<div class="card"><h2>Detalhe diário dos cálculos</h2><p class="hint">Jornadas de 16 do mês anterior a 15 deste mês. Toca num dia para ver os valores.</p><p class="hint">Valor hora: ${eur(rate)} · Suplemento noturno: 50%</p>${rows.join('')||'<p>Sem ocorrências ou horas noturnas neste período.</p>'}</div>`;
}
function salary(){const c=calc();return `${monthBar()}<h1>Detalhes do vencimento</h1><div class="card">${row('Salário base',eur(c.base))}${row('Diuturnidades',eur(c.seniority))}${row('Subsídio de turno',eur(c.shiftPay))}${row('Noturnas regulares ('+c.regularHours.toFixed(2)+' h)',eur(c.nightPay))}${row('Noturnas suplementares',c.extraNight.toFixed(2)+' h')}${row('Prémio 4.º turno',eur(c.premium))}${row('Trabalho suplementar pago',eur(c.extra))}${row('Sugestões de melhoria',eur(c.suggestionPay))}${row('Faltas ('+c.absenceHours.toFixed(2)+' h)','-'+eur(c.absence))}${row('Ajuste subsídio de turno','-'+eur(c.shiftDed))}${c.subsidy?row('Subsídio '+(month.getMonth()===6?'de férias':'de Natal'),eur(c.subsidy)):''}${row('Bruto',eur(c.gross))}</div><div class="card">${row('Segurança Social',eur(c.ss))}${row('IRS',eur(c.irs))}${row('Líquido',eur(c.net))}${row('Banco de horas',c.bank.toFixed(2)+' h')}</div><div class="card"><h2>Simulador de trabalho suplementar</h2><p class="hint">Experimenta um horário sem alterar o calendário nem o salário guardado.</p><label>Dia do trabalho suplementar</label><input id="simDate" type="date" value="${key(new Date(month.getFullYear(),month.getMonth(),1))}"><label>Hora de entrada</label><input id="simStart" type="time" value="23:00"><label>Duração total de presença (horas)</label><input id="simDuration" type="text" inputmode="decimal" value="7"><label><input id="simPause" type="checkbox"> Descontar 30 minutos de pausa</label><label>Destino</label><select id="simPayment"><option>Receber dinheiro</option><option>Banco de horas</option></select><button id="simulate" class="primary" type="button">Calcular simulação</button><div id="simResult" aria-live="polite"></div></div>${dailyDetails()}`}
function calendar(){const y=month.getFullYear(),m=month.getMonth(),offset=weekday(new Date(y,m,1))-1,count=new Date(y,m+1,0).getDate();let cells='';for(let i=0;i<offset;i++)cells+='<span class="day blank"></span>';for(let n=1;n<=count;n++){const d=new Date(y,m,n),k=key(d),e=baseEntry(k),cls=e.status==='Férias'?'vacation':['Falta','Falta com retribuição'].includes(e.status)?'absent':supplements(k).length?'extra':rules.holidays[k]?'holiday':rest(d)?'rest':'work';cells+=`<button class="day ${cls}" data-day="${k}">${n}</button>`}const countSuggestions=Math.max(0,Math.min(5,num(state.suggestions[mk(y,m+1)])));return `${monthBar()}<h1>Calendário</h1><p class="muted">Seleciona um dia para registar a ocorrência.</p><div class="card"><div class="week">${['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'].map(x=>`<span>${x}</span>`).join('')}</div><div class="days">${cells}</div></div><div class="legend">${[['#e3e7eb','Trabalho'],['#ffc988','Folga'],['#fff09c','Feriado'],['#ffabab','Falta'],['#b9ebc7','Férias'],['#a8ceff','Suplementar']].map(([c,t])=>`<span><i class="dot" style="background:${c}"></i>${t}</span>`).join('')}</div><div class="card"><h2>⭐ Sugestões de melhoria implementadas</h2><div class="step"><button id="minus" aria-label="Retirar sugestão">−</button><b id="suggestCount">${countSuggestions} / 5</b><button id="plus" aria-label="Adicionar sugestão">+</button></div><div class="stars">${'★'.repeat(countSuggestions)}${'☆'.repeat(5-countSuggestions)}</div>${row('Prémio do mês',eur(countSuggestions*30))}</div><button id="resetMonth" type="button" style="width:100%;padding:14px;border-radius:12px;border:1px solid #c0392b;background:#fff1f0;color:#a52720;font-weight:700;margin-top:10px">Repor mês</button>`}
function annual(){const y=month.getFullYear(),max=annualMode==='elapsed'?month.getMonth()+1:12;let gross=0,net=0,irs=0,ss=0,details='';for(let m=1;m<=max;m++){const c=calc(y,m);gross+=c.gross;net+=c.net;irs+=c.irs;ss+=c.ss;details+=row(new Date(y,m-1,1).toLocaleDateString('pt-PT',{month:'long'}),eur(c.net))}return `${monthBar()}<h1>Rendimento anual</h1><div class="toggle"><button data-mode="elapsed" class="${annualMode==='elapsed'?'active':''}">Meses decorridos</button><button data-mode="all" class="${annualMode==='all'?'active':''}">Ano completo</button></div><div class="card">${row('Bruto anual',eur(gross))}${row('IRS anual',eur(irs))}${row('Segurança Social',eur(ss))}${row('Líquido anual',eur(net))}</div><div class="card"><h2>Detalhe mensal</h2>${details||'<p>Sem meses decorridos.</p>'}</div><p class="hint">Ano completo: projeção dos 12 meses com os registos atuais. Não é um extrato de pagamentos efetivos.</p>`}
function settings(){const s=state.settings,options=(from,to,val)=>Array.from({length:to-from+1},(_,i)=>{let x=from+i;return `<option value="${x}" ${+val===x?'selected':''}>${x}</option>`}).join('');return `<h1>Definições</h1><form id="settingsForm"><div class="card"><label>Salário base (€)</label><input name="base" inputmode="decimal" value="${s.base}"><label>Número de diuturnidades (42,81 € cada)</label><select name="seniority">${options(0,4,s.seniority)}</select><label>Turno</label><select name="shift">${[1,2,4,5].map(x=>`<option value="${x}" ${+s.shift===x?'selected':''}>Turno ${x}</option>`).join('')}</select><label>Situação fiscal</label><select name="marital">${['Não casado','Casado (1 titular)','Casado (2 titulares)'].map((x,i)=>`<option value="${i}" ${+s.marital===i?'selected':''}>${x}</option>`).join('')}</select><label>Dependentes</label><select name="depend">${options(0,5,s.depend)}</select><label>IRS Jovem</label><select name="youth" id="youth"><option value="false" ${s.youth!=='true'?'selected':''}>Não</option><option value="true" ${s.youth==='true'?'selected':''}>Sim</option></select><div id="youthFields"><label>Ano de IRS Jovem</label><select name="youthYear">${options(1,10,s.youthYear)}</select></div></div><label for="interfaceTheme">Interface</label><select name="interfaceTheme" id="interfaceTheme"><option value="modern" ${(!s.interfaceTheme||s.interfaceTheme==='modern')?'selected':''}>Modern Finance</option><option value="dark" ${s.interfaceTheme==='dark'?'selected':''}>Dark Premium</option><option value="minimal" ${s.interfaceTheme==='minimal'?'selected':''}>Clean Minimal</option><option value="pro" ${s.interfaceTheme==='pro'?'selected':''}>Dashboard Pro</option></select><button class="primary">Guardar definições</button></form><div class="card"><h2>Histórico salarial</h2><p class="hint">Regista a data em que o novo salário e turno entram em vigor. Os meses anteriores mantêm os valores antigos.</p><div id="historyList">${(state.salaryHistory||[]).map((x,i)=>`<div class="row"><span>${x.date}: ${eur(num(x.base))} · Turno ${x.shift} · ${x.seniority} diut.</span><button type="button" data-delete-history="${i}">Eliminar</button></div>`).join('')||'<p class="hint">Sem alterações registadas.</p>'}</div><form id="historyForm"><label>Data de entrada em vigor</label><input type="date" name="date" required><label>Novo salário base (€)</label><input name="base" inputmode="decimal" value="${s.base}" required><label>Turno a partir da data</label><select name="shift">${[1,2,4,5].map(x=>`<option value="${x}" ${+s.shift===x?'selected':''}>Turno ${x}</option>`).join('')}</select><label>Diuturnidades a partir da data</label><select name="seniority">${options(0,4,s.seniority)}</select><button class="primary">Adicionar alteração</button></form></div><div class="card"><h2>Cópia de segurança</h2><button id="export" class="secondary">Exportar registos (JSON)</button><label>Importar registos</label><input id="import" type="file" accept=".json,application/json"></div><p class="hint">IRS Jovem: simulação de retenção, sujeita a elegibilidade e limite anual de isenção. Não equivale à liquidação final.</p>`}
function showDay(k){
 const d=new Date(k+'T12:00:00'),sh=schedule(d),expected=rest(d)?'Folga':sh?clock(sh.start):'Sem horário';
 const box=document.createElement('div');box.className='modal';document.body.append(box);
 const escape=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
 let editing=-1;
 function labelEntry(e){if(e.status==='FHD')return 'FHD · entrada '+(e.arrival||'?');if(e.status==='Falta com retribuição')return 'Falta com retribuição · '+(e.absenceScope==='Horas'?(e.absenceDuration||'?')+' h':'dia completo');if(e.status==='Trabalho suplementar')return 'Trabalho suplementar · '+(e.extraStart||'?')+' · '+(e.duration||'?')+' h';return e.status}
 function list(){const entries=dayEntries(k);return entries.length?entries.map((e,i)=>`<div class="row"><span>${escape(labelEntry(e))}</span><span><button type="button" data-edit="${i}">Editar</button> <button type="button" data-remove="${i}">Eliminar</button></span></div>`).join(''):'<p class="hint">Sem ocorrências registadas.</p>'}
 function draw(form=false){const entries=dayEntries(k),e=editing>=0?entries[editing]||{}:{};
 box.innerHTML=`<div class="sheet" role="dialog" aria-modal="true"><h2>${d.toLocaleDateString('pt-PT',{day:'numeric',month:'long',year:'numeric'})}</h2><p class="hint">Entrada prevista: ${expected}</p><h3>Registos do dia</h3>${list()}${form?`<form id="dayForm"><label>Tipo de registo</label><select id="status" name="status">${['Falta','Falta com retribuição','Férias','FHD','Trabalho suplementar'].map(x=>`<option ${x===e.status?'selected':''}>${x}</option>`).join('')}</select><div id="paidAbsence"><label>Período da falta</label><select name="absenceScope" id="absenceScope"><option ${e.absenceScope!=='Horas'?'selected':''}>Dia completo</option><option ${e.absenceScope==='Horas'?'selected':''}>Horas</option></select><div id="paidHours"><label>Hora de início da falta</label><input type="time" name="absenceStart" value="${escape(e.absenceStart||(!rest(d)&&sh?clock(sh.start):''))}"><label>Duração da falta (horas)</label><input name="absenceDuration" inputmode="decimal" value="${escape(e.absenceDuration||'1')}"></div></div><div id="fhd"><label>Hora real de entrada</label><input type="time" name="arrival" value="${escape(e.arrival||(!rest(d)&&sh?clock(sh.start):''))}"></div><div id="extra"><label>Hora de início</label><input type="time" name="extraStart" value="${escape(e.extraStart||'23:00')}"><label>Duração total de presença (horas)</label><input name="duration" inputmode="decimal" value="${escape(e.duration||'6,5')}"><label><input type="checkbox" name="breakPunch" ${e.breakPunch===true?'checked':''}> Descontar 30 minutos de pausa</label><label>Destino</label><select name="payment"><option ${e.payment!=='Banco de horas'?'selected':''}>Receber dinheiro</option><option ${e.payment==='Banco de horas'?'selected':''}>Banco de horas</option></select></div><button class="primary" type="submit">Guardar registo</button><button class="secondary" type="button" id="back">Voltar</button></form>`:'<button class="primary" id="addEntry">+ Adicionar registo</button><button class="secondary" id="closeDay">Fechar</button>'}</div>`;
 box.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>{editing=Number(b.dataset.edit);draw(true)});
 box.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.remove);if(!confirm('Eliminar este registo?'))return;const a=dayEntries(k).slice();a.splice(i,1);if(a.length)state.days[k]={entries:a};else delete state.days[k];save();render();draw(false)});
 if(!form){box.querySelector('#addEntry').onclick=()=>{editing=-1;draw(true)};box.querySelector('#closeDay').onclick=()=>box.remove();return}
 const select=box.querySelector('#status');function fields(){const v=select.value;box.querySelector('#fhd').classList.toggle('hidden',v!=='FHD');box.querySelector('#paidAbsence').classList.toggle('hidden',v!=='Falta com retribuição');box.querySelector('#paidHours').classList.toggle('hidden',v!=='Falta com retribuição'||box.querySelector('#absenceScope').value!=='Horas');box.querySelector('#extra').classList.toggle('hidden',v!=='Trabalho suplementar')}select.onchange=fields;box.querySelector('#absenceScope').onchange=fields;fields();box.querySelector('#back').onclick=()=>draw(false);
 box.querySelector('#dayForm').onsubmit=ev=>{ev.preventDefault();const form=ev.target,a=Object.fromEntries(new FormData(form).entries());a.breakPunch=form.querySelector('[name=breakPunch]').checked;
 if(a.status==='Falta com retribuição'&&a.absenceScope==='Horas'&&(!Number.isFinite(hval(a.absenceStart))||num(a.absenceDuration)<=0||num(a.absenceDuration)>24))return alert('Indica hora de início e duração válidas.');
 if(a.status==='FHD'&&!Number.isFinite(hval(a.arrival)))return alert('Indica a hora de entrada');
 if(a.status==='Trabalho suplementar'&&(!Number.isFinite(hval(a.extraStart))||num(a.duration)<=0||num(a.duration)>24))return alert('Indica hora e duração válidas');
 let entries=dayEntries(k).slice();
 // Only one all-day absence or FHD per day. Supplementary work can have several entries.
 if(a.status!=='Trabalho suplementar'&&entries.some((x,i)=>i!==editing&&x.status!=='Trabalho suplementar'))return alert('Já existe uma ocorrência de dia inteiro ou FHD. Edita ou elimina essa ocorrência primeiro.');
 if(a.status==='Férias'||a.status==='Falta'){ if(entries.some((x,i)=>i!==editing))return alert('Férias e faltas são registos de dia inteiro. Elimina primeiro as outras ocorrências.');}
 if(entries.some((x,i)=>i!==editing&&['Férias','Falta'].includes(x.status)))return alert('Este dia está marcado como férias ou falta.');
 if(editing>=0)entries[editing]=a;else entries.push(a);state.days[k]={entries};save();render();editing=-1;draw(false)};
 }
 box.onclick=ev=>{if(ev.target===box)box.remove()};draw(false)
}
function simulateExtra(){
 const day=$('#simDate').value, start=$('#simStart').value, duration=num($('#simDuration').value);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(hval(start))||duration<=0||duration>24){$('#simResult').textContent='Indica uma data, hora e duração válidas (até 24 horas).';return}
 const d=new Date(day+'T12:00:00');if(Number.isNaN(d.getTime()))return;
 const s=state.settings,div=+s.shift<=2?40:+s.shift===4?37.5:33;
 const rate=(num(s.base)+num(s.seniority)*42.81)*12/(div*52);
 const payment=$('#simPayment').value;
 const result=supplement(d,{status:'Trabalho suplementar',extraStart:start,duration:String(duration),breakPunch:$('#simPause').checked,payment},rate);
 const baseline=calc(),grossDelta=result.pay;
 const baseWithoutSubsidy=baseline.gross-baseline.subsidy;
 const newIrs=taxAfterYouth(irsFor(baseWithoutSubsidy+grossDelta),baseWithoutSubsidy+grossDelta)+(baseline.subsidy>0?taxAfterYouth(irsFor(baseline.subsidy),baseline.subsidy):0);
 const irsDelta=Math.round((newIrs-baseline.irs)*100)/100;
 const ssDelta=Math.round((baseline.gross+grossDelta)*.11*100)/100-baseline.ss;
 const netDelta=grossDelta-irsDelta-ssDelta;
 $('#simResult').innerHTML='<div class="row"><span>Tipo de dia</span><strong>'+(rest(d)?'Folga':'Trabalho')+'</strong></div>'+row('Horas noturnas',result.night.toFixed(2)+' h')+row('Banco de horas',result.bank.toFixed(2)+' h')+row('Valor bruto adicional',eur(grossDelta))+row('Impacto líquido aproximado',eur(netDelta));
}
function resetMonth(){
 const y=month.getFullYear(),m=month.getMonth()+1,prefix=mk(y,m)+'-';
 const count=Object.keys(state.days).filter(k=>k.startsWith(prefix)).length;
 const suggestions=num(state.suggestions[mk(y,m)]);
 if(!count&&!suggestions){alert('Este mês já não tem registos para eliminar.');return}
 if(!confirm(`Repor ${month.toLocaleDateString('pt-PT',{month:'long',year:'numeric'})}?\n\nSerão eliminados ${count} registo(s) do calendário e ${suggestions} sugestão(ões) de melhoria deste mês. Esta ação não pode ser anulada.`))return;
 for(const k of Object.keys(state.days))if(k.startsWith(prefix))delete state.days[k];
 delete state.suggestions[mk(y,m)];save();render();
}
function applyInterface(){
 const theme=['modern','dark','minimal','pro'].includes(state.settings.interfaceTheme)?state.settings.interfaceTheme:'modern';
 document.documentElement.setAttribute('data-salary-interface',theme);
 let sheet=document.getElementById('salary-interface-styles');
 if(!sheet){sheet=document.createElement('style');sheet.id='salary-interface-styles';document.head.appendChild(sheet)}
 sheet.textContent=`
 :root{--app-bg:#eaf1f8;--app-card:#fff;--app-text:#1a3149;--app-muted:#677c8e;--app-primary:#123d70;--app-border:#e9eef4;--app-radius:18px;--app-shadow:0 3px 14px #173f6c12}
 body{background:var(--app-bg)!important;color:var(--app-text)!important}
 main{color:var(--app-text)!important}
 .card{background:var(--app-card)!important;color:var(--app-text)!important;border-radius:var(--app-radius)!important;box-shadow:var(--app-shadow)!important;border:1px solid var(--app-border)!important}
 .hero{background:linear-gradient(125deg,var(--app-primary),#246caa)!important;color:#fff!important;border:0!important}
 .hero .muted{color:#d7e7f7!important}
 .muted,.hint{color:var(--app-muted)!important}
 .row{border-color:var(--app-border)!important}
 header{background:var(--app-primary)!important}
 nav,nav button{background:var(--app-card)!important;color:var(--app-muted)!important}
 nav button.active{color:var(--app-primary)!important}
 .primary{background:var(--app-primary)!important;color:#fff!important}
 input,select{background:var(--app-card)!important;color:var(--app-text)!important;border-color:var(--app-border)!important}
 .sheet{background:var(--app-card)!important;color:var(--app-text)!important}
 .day.work{background:#e3e7eb!important;color:#16304a!important}
 .day.rest{background:#ffc988!important;color:#16304a!important}
 .day.holiday{background:#fff09c!important;color:#16304a!important}
 .day.absent{background:#ffabab!important;color:#16304a!important}
 .day.vacation{background:#b9ebc7!important;color:#16304a!important}
 .day.extra{background:#a8ceff!important;color:#16304a!important}
 html[data-salary-interface=dark]{--app-bg:#0b1420;--app-card:#172536;--app-text:#e8f0fb;--app-muted:#b0c4db;--app-primary:#173e74;--app-border:#30445b;--app-radius:18px;--app-shadow:none}
 html[data-salary-interface=dark] .hero{background:linear-gradient(135deg,#142e59,#2867bd)!important}
 html[data-salary-interface=dark] .day.work{background:#394758!important;color:#eaf1f8!important}
 html[data-salary-interface=dark] .day.rest{background:#946330!important;color:#fff!important}
 html[data-salary-interface=dark] .day.holiday{background:#a58b2f!important;color:#fff!important}
 html[data-salary-interface=dark] .day.absent{background:#903e46!important;color:#fff!important}
 html[data-salary-interface=dark] .day.vacation{background:#26754b!important;color:#fff!important}
 html[data-salary-interface=dark] .day.extra{background:#275c9a!important;color:#fff!important}
 html[data-salary-interface=minimal]{--app-bg:#f5f5f7;--app-card:#fff;--app-text:#24242b;--app-muted:#767680;--app-primary:#3677c8;--app-border:#ececf0;--app-radius:24px;--app-shadow:none}
 html[data-salary-interface=minimal] .hero{background:#fff!important;color:#202936!important;border:1px solid #e5e9ee!important}
 html[data-salary-interface=minimal] .hero .muted{color:#667788!important}
 html[data-salary-interface=minimal] .card{padding:22px!important}
 html[data-salary-interface=pro]{--app-bg:#e6edf5;--app-card:#f9fbfe;--app-text:#11263f;--app-muted:#4e647c;--app-primary:#183f66;--app-border:#c7d5e3;--app-radius:8px;--app-shadow:0 1px 4px #1a34451c}
 html[data-salary-interface=pro] .card{padding:13px!important}
 html[data-salary-interface=pro] .row{padding:5px 0!important;font-size:13px}
 html[data-salary-interface=pro] .metric{font-size:21px!important}
 html[data-salary-interface=pro] .hero{background:linear-gradient(90deg,#173d63,#225c85)!important}
 `;
}
function render(){applyInterface();const v=$('#view');v.innerHTML=({home,calendar,salary,annual,settings})[tab]();document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));v.querySelectorAll('[data-move]').forEach(b=>b.onclick=()=>{month=new Date(month.getFullYear(),month.getMonth()+Number(b.dataset.move),1);render()});v.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;render()});v.querySelectorAll('[data-day]').forEach(b=>b.onclick=()=>showDay(b.dataset.day));if(tab==='salary'){$('#simulate').onclick=simulateExtra;}if(tab==='calendar'){$('#resetMonth').onclick=resetMonth;const k=mk(month.getFullYear(),month.getMonth()+1);$('#minus').onclick=()=>{state.suggestions[k]=Math.max(0,num(state.suggestions[k])-1);save();render()};$('#plus').onclick=()=>{state.suggestions[k]=Math.min(5,num(state.suggestions[k])+1);save();render()}}if(tab==='annual')v.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{annualMode=b.dataset.mode;render()});if(tab==='settings'){
 $('#historyForm').onsubmit=ev=>{ev.preventDefault();const f=Object.fromEntries(new FormData(ev.target).entries());if(!addSalaryChange(f.date,f.base,f.shift,f.seniority)){alert('Verifica os dados e a data.');return;}render()};
 document.querySelectorAll('[data-delete-history]').forEach(b=>b.onclick=()=>{if(!confirm('Eliminar esta alteração salarial?'))return;state.salaryHistory.splice(Number(b.dataset.deleteHistory),1);save();render()});
 const update=()=>$('#youthFields').classList.toggle('hidden',$('#youth').value!=='true');$('#youth').onchange=update;update();$('#settingsForm').onsubmit=x=>{x.preventDefault();state.settings={...state.settings,...Object.fromEntries(new FormData(x.target).entries())};state.salaryBaseline={base:state.settings.base,shift:state.settings.shift,seniority:state.settings.seniority};Object.assign(baselineSalarySettings,state.salaryBaseline);save();tab='home';render()};$('#export').onclick=()=>{let a=document.createElement('a'),u=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));a.href=u;a.download='meusalario-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),2000)};$('#import').onchange=async x=>{try{const f=x.target.files[0];if(!f)return;const d=JSON.parse(await f.text());if(!d.settings||!d.days)throw Error('Formato inválido');state.settings={...state.settings,...d.settings};state.days=d.days;state.suggestions=d.suggestions||{};state.salaryHistory=Array.isArray(d.salaryHistory)?d.salaryHistory:[];state.salaryBaseline=d.salaryBaseline||{base:state.settings.base,shift:state.settings.shift,seniority:state.settings.seniority};Object.assign(baselineSalarySettings,state.salaryBaseline);save();render();alert('Dados importados.')}catch(e){alert('Erro: '+e.message)}}}}
$('#nav').onclick=x=>{const b=x.target.closest('[data-tab]');if(b){tab=b.dataset.tab;render()}};fetch('rules.json?v=5.5').then(r=>{if(!r.ok)throw Error('Regras não encontradas');return r.json()}).then(x=>{rules=x;render()}).catch(e=>{$('#view').textContent='Erro ao carregar regras: '+e.message});if('serviceWorker'in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('sw.js').catch(console.warn);
