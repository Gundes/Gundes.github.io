/* Meu Salário Órion: estatísticas públicas e medição consentida, sem credenciais no navegador. */
(()=>{'use strict';
const MEASUREMENT_ID='G-Y9RTPJ36M3';
const CONSENT_KEY='nova_analytics_consent_v1';
let consent=localStorage.getItem(CONSENT_KEY);
let started=false;
function startAnalytics(){
 if(started||consent!=='yes')return;
 started=true;
 window.dataLayer=window.dataLayer||[];
 function gtag(){window.dataLayer.push(arguments)}
 window.gtag=gtag;
 gtag('js',new Date());
 gtag('config',MEASUREMENT_ID,{send_page_view:true});
 const script=document.createElement('script');script.async=true;
 script.src='https://www.googletagmanager.com/gtag/js?id='+encodeURIComponent(MEASUREMENT_ID);
 document.head.appendChild(script);
}
function choose(value){consent=value;localStorage.setItem(CONSENT_KEY,value);document.getElementById('nova-consent-banner')?.remove();if(value==='yes')startAnalytics()}
function banner(){
 if(consent!==null||document.getElementById('nova-consent-banner'))return;
 const el=document.createElement('div');el.id='nova-consent-banner';
 el.style.cssText='position:fixed;z-index:9999;bottom:82px;left:12px;right:12px;max-width:520px;margin:auto;padding:14px;border-radius:14px;background:#20344b;color:white;box-shadow:0 4px 22px #0005;font:14px system-ui';
 el.innerHTML='<div style="margin-bottom:10px">Permites estatísticas anónimas de utilização para melhorar a aplicação? Não são enviados valores salariais nem registos do calendário.</div><div style="display:flex;gap:8px"><button type="button" data-consent="no" style="flex:1;padding:9px;border:0;border-radius:8px">Recusar</button><button type="button" data-consent="yes" style="flex:1;padding:9px;border:0;border-radius:8px;background:#80d6b0">Aceitar</button></div>';
 el.querySelector('[data-consent=yes]').onclick=()=>choose('yes');el.querySelector('[data-consent=no]').onclick=()=>choose('no');document.body.appendChild(el);
}
function number(v){return typeof v==='number'&&Number.isFinite(v)?new Intl.NumberFormat('pt-PT').format(v):'Indisponível'}
let lastData=null;
async function stats(){
 try{const response=await fetch('./analytics-stats.json',{cache:'no-store'});if(!response.ok)throw Error('missing');const data=await response.json();
  if(typeof data.pageViews!=='number'||typeof data.totalUsers!=='number')throw Error('invalid');lastData=data;
 }catch{lastData=null}
 updateCard();
}
function updateCard(){
 const main=document.getElementById('view');if(!main)return;
 const h=Array.from(main.querySelectorAll('h1')).find(x=>x.textContent.trim()==='Sobre a aplicação');
 if(!h){document.getElementById('nova-analytics-card')?.remove();return}
 let card=document.getElementById('nova-analytics-card');if(!card){card=document.createElement('div');card.id='nova-analytics-card';card.className='card';const historyHeading=Array.from(main.querySelectorAll('h2')).find(x=>x.textContent.trim()==='Histórico de versões');const historyCard=historyHeading?.closest('.card');if(historyCard)historyCard.before(card);else h.after(card)}
 const views=lastData?.pageViews,users=lastData?.totalUsers;
 card.innerHTML='<h2>Estatísticas da aplicação</h2><div class="row"><span>👁️ Visualizações totais</span><strong>'+number(views)+'</strong></div><div class="row"><span>👥 Visitantes únicos</span><strong>'+number(users)+'</strong></div><p class="hint">Dados do Google Analytics desde o início da medição. Atualização diária.</p><button id="nova-privacy-settings" type="button" class="secondary">Preferências de estatísticas</button>';
 card.querySelector('#nova-privacy-settings').onclick=()=>{localStorage.removeItem(CONSENT_KEY);consent=null;banner()};
}
function init(){if(consent==='yes')startAnalytics();else if(consent===null)banner();stats();const main=document.getElementById('view');if(main){let queued=false;new MutationObserver(()=>{if(queued)return;queued=true;queueMicrotask(()=>{queued=false;updateCard()})}).observe(main,{childList:true,subtree:false})}setInterval(stats,6*60*60*1000)}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
