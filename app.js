/* ===================================================================
   CRICKBAR — app.js
   Pure frontend SPA. Hash routing + instant calculators + tournament mode.
   =================================================================== */

/* ---------- helpers ---------- */

// Convert cricket-notation overs (e.g. 19.4 = 19 overs + 4 balls) to a decimal.
function oversToDecimal(v){
  v = parseFloat(v);
  if (isNaN(v)) return NaN;
  const whole = Math.trunc(v);
  let balls = Math.round((Math.abs(v) - Math.abs(whole)) * 10);
  if (balls >= 6) balls = 5; // guard against bad input like 19.9
  const sign = v < 0 ? -1 : 1;
  return sign * (Math.abs(whole) + balls / 6);
}

function fmt(n, dp=2){
  if (!isFinite(n)) return '—';
  return Number(n.toFixed(dp)).toLocaleString(undefined, {minimumFractionDigits: dp, maximumFractionDigits: dp});
}
function signed(n, dp=3){
  if (!isFinite(n)) return '—';
  const s = n > 0 ? '+' : '';
  return s + fmt(n, dp);
}
function clamp(n,min,max){ return Math.max(min, Math.min(max,n)); }
function el(tag, attrs={}, html=''){
  const e = document.createElement(tag);
  Object.entries(attrs).forEach(([k,v])=> e.setAttribute(k,v));
  if (html) e.innerHTML = html;
  return e;
}

/* ---------- DLS simplified resource model ----------
   Non-official, simplified exponential-decay approximation of resource %
   remaining, parameterised by wickets lost. Clearly labelled as an estimate
   throughout the UI — not the licensed ICC Duckworth–Lewis–Stern method. */
const DLS_Z0 = [100.0, 98.0, 94.5, 88.5, 80.5, 70.0, 58.0, 44.0, 28.0, 12.0, 0.0];
const DLS_B  = [0.0345,0.0364,0.0394,0.0441,0.0511,0.0635,0.0833,0.1220,0.2220,0.5200,1];
function dlsResource(oversRemaining, wicketsLost){
  wicketsLost = clamp(Math.round(wicketsLost),0,10);
  if (wicketsLost >= 10) return 0;
  const z0 = DLS_Z0[wicketsLost], b = DLS_B[wicketsLost];
  oversRemaining = clamp(oversRemaining,0,50);
  return z0 * (1 - Math.exp(-b * oversRemaining));
}

/* ===================================================================
   TOOL DEFINITIONS
   Each tool: id, icon, name, desc, fields[], calculate(values)->resultModel, formula html
   =================================================================== */
const TOOLS = [
{
  id:'nrr', icon:'📊', name:'Net Run Rate Calculator',
  desc:'Work out a team\u2019s NRR from runs and overs for one match or a stretch of the season.',
  fields:[
    {id:'runsFor', label:'Runs scored', type:'number', min:0, placeholder:'e.g. 178'},
    {id:'oversFor', label:'Overs faced', type:'number', step:'0.1', min:0, placeholder:'e.g. 20 or 19.4'},
    {id:'runsAgainst', label:'Runs conceded', type:'number', min:0, placeholder:'e.g. 162'},
    {id:'oversAgainst', label:'Overs bowled', type:'number', step:'0.1', min:0, placeholder:'e.g. 20'},
  ],
  calculate(v){
    const of_ = oversToDecimal(v.oversFor), oa = oversToDecimal(v.oversAgainst);
    if (!of_ || !oa) return null;
    const nrr = (v.runsFor/of_) - (v.runsAgainst/oa);
    const tag = nrr > 0 ? {text:'Positive NRR — strong run-rate edge', cls:''} :
                nrr < 0 ? {text:'Negative NRR — run-rate deficit', cls:'danger'} :
                {text:'Dead level on run rate', cls:'warn'};
    return {
      figure: signed(nrr,3), unit:'NRR',
      tag,
      sub:`Run rate scored: <b>${fmt(v.runsFor/of_,2)}</b> per over · Run rate conceded: <b>${fmt(v.runsAgainst/oa,2)}</b> per over.`,
      breakdown:[['Runs / overs scored', `${v.runsFor} / ${v.oversFor}`],['Runs / overs conceded', `${v.runsAgainst} / ${v.oversAgainst}`]]
    };
  },
  formula:`<div class="formula-box">NRR = (Runs scored ÷ Overs faced) − (Runs conceded ÷ Overs bowled)</div>
  <p>Overs are read in cricket notation, so 19.4 means 19 overs and 4 balls. A positive NRR means a team scores faster than it concedes on average — it's the usual tiebreaker in group-stage tables.</p>`
},
{
  id:'rrr', icon:'🎯', name:'Required Run Rate Calculator',
  desc:'Find the run rate a chasing team needs to maintain to hit the target.',
  fields:[
    {id:'target', label:'Target score', type:'number', min:1, placeholder:'e.g. 215'},
    {id:'current', label:'Current score', type:'number', min:0, placeholder:'e.g. 96'},
    {id:'oversDone', label:'Overs completed', type:'number', step:'0.1', min:0, placeholder:'e.g. 12.3'},
    {id:'totalOvers', label:'Total overs (innings)', type:'number', step:'0.1', min:1, placeholder:'e.g. 20'},
  ],
  calculate(v){
    const od = oversToDecimal(v.oversDone), to_ = oversToDecimal(v.totalOvers);
    const oversLeft = to_ - od;
    const runsNeeded = v.target - v.current;
    if (oversLeft <= 0) return null;
    const rrr = runsNeeded / oversLeft;
    const tag = runsNeeded <= 0 ? {text:'Target already reached', cls:''} :
                rrr <= 6 ? {text:'Comfortable chase', cls:''} :
                rrr <= 9 ? {text:'Tricky, but on', cls:'warn'} :
                rrr <= 12 ? {text:'Tough ask', cls:'warn'} : {text:'Steep climb', cls:'danger'};
    return {
      figure: runsNeeded<=0 ? '0.00' : fmt(rrr,2), unit:'runs / over',
      tag,
      sub:`Needs <b>${Math.max(runsNeeded,0)} runs</b> off <b>${fmt(oversLeft,1)} overs</b> remaining.`,
      breakdown:[['Runs needed', Math.max(runsNeeded,0)],['Overs remaining', fmt(oversLeft,1)],['Current run rate', fmt(v.current/(od||1),2)]]
    };
  },
  formula:`<div class="formula-box">RRR = (Target − Current score) ÷ Overs remaining</div>
  <p>Overs remaining is the total innings length minus the overs already bowled. This is the flat-rate version — it doesn't account for required-acceleration curves or DLS par scores in interrupted matches.</p>`
},
{
  id:'batting-avg', icon:'🏏', name:'Batting Average Calculator',
  desc:'Total runs divided by completed innings (not-outs don\u2019t count as dismissals).',
  fields:[
    {id:'runs', label:'Total runs scored', type:'number', min:0, placeholder:'e.g. 1240'},
    {id:'innings', label:'Innings batted', type:'number', min:0, placeholder:'e.g. 28'},
    {id:'notOuts', label:'Not-out innings', type:'number', min:0, placeholder:'e.g. 4'},
  ],
  calculate(v){
    const dismissals = v.innings - v.notOuts;
    if (dismissals < 0) return {error:'Not-outs can\u2019t exceed total innings.'};
    if (dismissals === 0) return {
      figure:'∞', unit:'avg',
      tag:{text:'Undismissed across all innings', cls:''},
      sub:'No completed dismissals yet, so a true average can\u2019t be calculated.',
      breakdown:[['Runs', v.runs],['Innings', v.innings],['Not outs', v.notOuts]]
    };
    const avg = v.runs / dismissals;
    const tag = avg >= 50 ? {text:'Elite average', cls:''} : avg >= 35 ? {text:'Solid average', cls:''} : avg >= 20 ? {text:'Developing average', cls:'warn'} : {text:'Below par', cls:'danger'};
    return {
      figure: fmt(avg,2), unit:'avg',
      tag,
      sub:`<b>${dismissals}</b> dismissals from <b>${v.innings}</b> innings.`,
      breakdown:[['Runs', v.runs],['Dismissals', dismissals]]
    };
  },
  formula:`<div class="formula-box">Average = Total runs ÷ (Innings − Not outs)</div>
  <p>Not-out innings are excluded from the divisor because the batter wasn't dismissed — only completed innings count toward the average.</p>`
},
{
  id:'bowling-avg', icon:'🎳', name:'Bowling Average Calculator',
  desc:'Runs conceded per wicket taken — lower is better.',
  fields:[
    {id:'runsConceded', label:'Runs conceded', type:'number', min:0, placeholder:'e.g. 860'},
    {id:'wickets', label:'Wickets taken', type:'number', min:0, placeholder:'e.g. 34'},
  ],
  calculate(v){
    if (v.wickets === 0) return {
      figure:'∞', unit:'avg', tag:{text:'Wicketless so far', cls:'warn'},
      sub:'No wickets taken yet, so an average can\u2019t be calculated.',
      breakdown:[['Runs conceded', v.runsConceded],['Wickets', 0]]
    };
    const avg = v.runsConceded / v.wickets;
    const tag = avg <= 22 ? {text:'Excellent average', cls:''} : avg <= 30 ? {text:'Good average', cls:''} : avg <= 38 ? {text:'Average is a touch high', cls:'warn'} : {text:'Expensive', cls:'danger'};
    return { figure: fmt(avg,2), unit:'avg', tag, sub:`<b>${v.wickets}</b> wickets for <b>${v.runsConceded}</b> runs.`, breakdown:[['Runs conceded', v.runsConceded],['Wickets', v.wickets]] };
  },
  formula:`<div class="formula-box">Average = Runs conceded ÷ Wickets taken</div><p>Unlike batting average, lower is better here — it's the cost of each wicket in runs.</p>`
},
{
  id:'strike-rate', icon:'⚡', name:'Strike Rate Calculator',
  desc:'Batting strike rate — runs scored per 100 balls faced.',
  fields:[
    {id:'runs', label:'Runs scored', type:'number', min:0, placeholder:'e.g. 64'},
    {id:'balls', label:'Balls faced', type:'number', min:1, placeholder:'e.g. 41'},
  ],
  calculate(v){
    const sr = (v.runs/v.balls)*100;
    const tag = sr >= 150 ? {text:'Explosive', cls:''} : sr >= 100 ? {text:'Quick scoring', cls:''} : sr >= 70 ? {text:'Steady', cls:'warn'} : {text:'Slow going', cls:'danger'};
    return { figure: fmt(sr,2), unit:'SR', tag, sub:`<b>${v.runs}</b> runs off <b>${v.balls}</b> balls.`, breakdown:[['Runs', v.runs],['Balls faced', v.balls]] };
  },
  formula:`<div class="formula-box">Strike Rate = (Runs ÷ Balls faced) × 100</div><p>It tells you how many runs a batter would score, on average, for every 100 balls they face.</p>`
},
{
  id:'economy-rate', icon:'💰', name:'Economy Rate Calculator',
  desc:'Bowling economy — average runs conceded per over.',
  fields:[
    {id:'runs', label:'Runs conceded', type:'number', min:0, placeholder:'e.g. 38'},
    {id:'overs', label:'Overs bowled', type:'number', step:'0.1', min:0.1, placeholder:'e.g. 8 or 7.4'},
  ],
  calculate(v){
    const od = oversToDecimal(v.overs);
    if (!od) return null;
    const econ = v.runs/od;
    const tag = econ <= 5 ? {text:'Tight bowling', cls:''} : econ <= 7 ? {text:'Decent control', cls:''} : econ <= 9 ? {text:'A bit leaky', cls:'warn'} : {text:'Expensive spell', cls:'danger'};
    return { figure: fmt(econ,2), unit:'econ', tag, sub:`<b>${v.runs}</b> runs from <b>${v.overs}</b> overs.`, breakdown:[['Runs conceded', v.runs],['Overs bowled', v.overs]] };
  },
  formula:`<div class="formula-box">Economy = Runs conceded ÷ Overs bowled</div><p>Overs use cricket notation — 7.4 means 7 overs and 4 balls, converted internally to a decimal before dividing.</p>`
},
{
  id:'projection', icon:'📈', name:'Match Projection Tool',
  desc:'Project a final score from the current run rate.',
  fields:[
    {id:'runs', label:'Current runs', type:'number', min:0, placeholder:'e.g. 88'},
    {id:'oversDone', label:'Overs completed', type:'number', step:'0.1', min:0.1, placeholder:'e.g. 11.2'},
    {id:'totalOvers', label:'Total overs (innings)', type:'number', step:'0.1', min:1, placeholder:'e.g. 20'},
  ],
  calculate(v){
    const od = oversToDecimal(v.oversDone), to_ = oversToDecimal(v.totalOvers);
    if (!od || od > to_) return null;
    const crr = v.runs/od;
    const projected = v.runs + crr*(to_-od);
    return {
      figure: Math.round(projected), unit:'projected runs',
      tag:{text:`At ${fmt(crr,2)} runs/over`, cls:''},
      sub:`If the current run rate holds for the remaining <b>${fmt(to_-od,1)} overs</b>.`,
      breakdown:[['Current run rate', fmt(crr,2)],['Overs remaining', fmt(to_-od,1)],['Current score', v.runs]]
    };
  },
  formula:`<div class="formula-box">Projected score = Current runs + Current run rate × Overs remaining</div><p>A straight-line projection — it assumes the scoring rate from the first part of the innings continues unchanged, so treat it as a guide rather than a forecast.</p>`
},
{
  id:'comparison', icon:'⚖️', name:'Team Comparison Tool',
  desc:'Compare two teams or players side by side on average and strike rate.',
  fields:[
    {id:'nameA', label:'Team / player A name', type:'text', placeholder:'e.g. Strikers'},
    {id:'avgA', label:'A — batting average', type:'number', step:'0.1', min:0, placeholder:'e.g. 38.5'},
    {id:'srA', label:'A — strike rate', type:'number', step:'0.1', min:0, placeholder:'e.g. 128'},
    {id:'nameB', label:'Team / player B name', type:'text', placeholder:'e.g. Falcons'},
    {id:'avgB', label:'B — batting average', type:'number', step:'0.1', min:0, placeholder:'e.g. 41.2'},
    {id:'srB', label:'B — strike rate', type:'number', step:'0.1', min:0, placeholder:'e.g. 119'},
  ],
  calculate(v){
    const nameA = v.nameA || 'Team A', nameB = v.nameB || 'Team B';
    const scoreA = v.avgA*0.5 + v.srA*0.5, scoreB = v.avgB*0.5 + v.srB*0.5;
    const winner = scoreA === scoreB ? 'Even matchup' : (scoreA > scoreB ? nameA : nameB);
    return {
      figure: winner, unit: scoreA===scoreB ? '' : 'rated ahead',
      tag:{text: scoreA===scoreB ? 'Too close to call' : `${winner} edges it`, cls:''},
      sub:`Composite rating blends average and strike rate equally.`,
      breakdown:[[nameA+' rating', fmt(scoreA,1)],[nameB+' rating', fmt(scoreB,1)],[nameA+' avg / SR', `${v.avgA} / ${v.srA}`],[nameB+' avg / SR', `${v.avgB} / ${v.srB}`]]
    };
  },
  formula:`<div class="formula-box">Composite rating = (Average × 0.5) + (Strike rate × 0.5)</div><p>A simple, transparent blend so you can see at a glance who has the edge across both consistency (average) and tempo (strike rate). Weight the two however suits your eye-test — this is a guide, not a ranking system.</p>`
},
{
  id:'dls', icon:'🌧️', name:'DLS Method Calculator',
  desc:'A simplified, non-official estimate of a revised target after a rain interruption.',
  fields:[
    {id:'t1score', label:'Team 1 final score', type:'number', min:0, placeholder:'e.g. 250'},
    {id:'t1overs', label:'Team 1 overs faced', type:'number', step:'0.1', min:1, placeholder:'e.g. 50'},
    {id:'t2oversAvail', label:'Team 2 overs available (after reduction)', type:'number', step:'0.1', min:1, placeholder:'e.g. 32'},
    {id:'t2wickets', label:'Team 2 wickets lost so far (optional)', type:'number', min:0, max:9, placeholder:'e.g. 2'},
    {id:'t2score', label:'Team 2 current score (optional)', type:'number', min:0, placeholder:'e.g. 70'},
    {id:'t2oversDone', label:'Team 2 overs played so far (optional)', type:'number', step:'0.1', min:0, placeholder:'e.g. 14'},
  ],
  calculate(v){
    const t1overs = oversToDecimal(v.t1overs), t2avail = oversToDecimal(v.t2oversAvail);
    if (!t1overs || !t2avail) return null;
    const team1Resources = dlsResource(t1overs, 0); // assume team 1 used its full quota
    const wkts = v.t2wickets || 0;
    const team2Resources = dlsResource(t2avail, wkts);
    const revisedTarget = Math.floor(v.t1score * (team2Resources/team1Resources)) + 1;
    let rrr = null, oversLeft = null;
    if (v.t2score !== '' && v.t2oversDone !== '' && v.t2oversDone !== undefined){
      const t2done = oversToDecimal(v.t2oversDone) || 0;
      oversLeft = t2avail - t2done;
      if (oversLeft > 0) rrr = (revisedTarget - (v.t2score||0)) / oversLeft;
    }
    let difficulty;
    if (rrr === null) difficulty = {text:'Add current score & overs for required rate', cls:'warn'};
    else difficulty = rrr<=6 ? {text:'Comfortable chase', cls:''} : rrr<=9 ? {text:'Tricky, but on', cls:'warn'} : rrr<=12 ? {text:'Tough ask', cls:'warn'} : {text:'Extremely difficult', cls:'danger'};
    const breakdown = [
      ['Team 1 resources used', fmt(team1Resources,1)+'%'],
      ['Team 2 resources available', fmt(team2Resources,1)+'%'],
    ];
    if (rrr!==null) breakdown.push(['Required run rate', fmt(rrr,2)], ['Overs left to chase', fmt(oversLeft,1)]);
    return {
      figure: revisedTarget, unit:'revised target',
      tag: difficulty,
      sub:`Team 2 need <b>${revisedTarget}</b> to win from <b>${v.t2oversAvail}</b> overs, based on a simplified resource model.`,
      breakdown
    };
  },
  formula:`<div class="formula-box">Revised target = Team 1 score × (Team 2 resources % ÷ Team 1 resources %) + 1</div>
  <p>Resource percentages here come from a simplified exponential approximation of the classic resource curve, parameterised by overs remaining and wickets lost. <b>This is a fan-made estimate</b> and will not exactly match the official ICC Duckworth–Lewis–Stern numbers used in real matches — use it to get a feel for how a reduction affects the chase, not as a match-deciding figure.</p>`
},
];

const TOURNAMENT_TOOL = { id:'tournament', icon:'🏆', name:'Tournament Mode (Custom)', desc:'Build your own league: points table, NRR rankings, qualification scenarios and a summary dashboard.' };

/* ===================================================================
   GRID RENDERING
   =================================================================== */
function toolCardHTML(t){
  return `<div class="tool-card">
    <span class="tool-icon">${t.icon}</span>
    <h3>${t.name}</h3>
    <p>${t.desc}</p>
    <a class="btn btn-primary" href="#/${t.id==='tournament'?'tournament':'tool/'+t.id}" data-link>Calculate</a>
  </div>`;
}
function renderGrids(){
  const all = [...TOOLS, TOURNAMENT_TOOL];
  document.getElementById('toolGrid').innerHTML = all.map(toolCardHTML).join('');
  document.getElementById('toolGridFull').innerHTML = all.map(toolCardHTML).join('');
}

/* ===================================================================
   SEARCH
   =================================================================== */
function setupSearch(){
  const input = document.getElementById('heroSearchInput');
  const resultsBox = document.getElementById('searchResults');
  const all = [...TOOLS, TOURNAMENT_TOOL];
  function run(){
    const q = input.value.trim().toLowerCase();
    if (!q){ resultsBox.hidden = true; resultsBox.innerHTML=''; return; }
    const matches = all.filter(t => t.name.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q) || t.id.includes(q));
    resultsBox.hidden = false;
    resultsBox.innerHTML = matches.length
      ? matches.map(t=>`<a href="#/${t.id==='tournament'?'tournament':'tool/'+t.id}" data-link>${t.icon} ${t.name}</a>`).join('')
      : `<div class="search-empty">No calculator matches “${q}”.</div>`;
  }
  input.addEventListener('input', run);
  document.getElementById('heroSearch').addEventListener('submit', e=>{
    e.preventDefault();
    const all2 = [...TOOLS, TOURNAMENT_TOOL];
    const q = input.value.trim().toLowerCase();
    const first = all2.find(t => t.name.toLowerCase().includes(q));
    if (first) location.hash = first.id==='tournament' ? '#/tournament' : '#/tool/'+first.id;
  });
}

/* ===================================================================
   GENERIC CALCULATOR PAGE
   =================================================================== */
let currentTool = null;

function renderCalcPage(toolId){
  const tool = TOOLS.find(t=>t.id===toolId);
  if (!tool){ showView('view-404'); return; }
  currentTool = tool;
  document.getElementById('calcIcon').textContent = tool.icon;
  document.getElementById('calcTitle').textContent = tool.name;
  document.getElementById('calcSubtitle').textContent = tool.desc;
  document.getElementById('calcFormulaBody').innerHTML = tool.formula;
  document.title = `${tool.name} — Crickbar`;

  const form = document.getElementById('calcForm');
  form.innerHTML = tool.fields.map(f=>`
    <label class="field">
      <span>${f.label}</span>
      <input type="${f.type}" id="f_${f.id}" placeholder="${f.placeholder||''}"
        ${f.min!==undefined?`min="${f.min}"`:''} ${f.max!==undefined?`max="${f.max}"`:''} ${f.step?`step="${f.step}"`:''}>
    </label>`).join('') + `<div class="submit-row"><button type="submit" class="btn btn-primary">Calculate</button></div>`;

  const resultBody = document.getElementById('calcResultBody');
  const resultActions = document.getElementById('resultActions');
  resultBody.className = 'result-empty';
  resultBody.innerHTML = 'Fill in the inputs to see your result.';
  resultActions.hidden = true;

  function computeAndRender(showErrors){
    const values = {};
    let hasAny = false, hasRequired = true;
    tool.fields.forEach(f=>{
      const inputEl = document.getElementById('f_'+f.id);
      let val = inputEl.value;
      const optional = /optional/i.test(f.label);
      if (val === ''){
        if (!optional) hasRequired = false;
        values[f.id] = f.type==='number' ? '' : '';
      } else {
        hasAny = true;
        values[f.id] = f.type==='number' ? parseFloat(val) : val;
      }
    });
    if (!hasAny || !hasRequired){
      resultBody.className = 'result-empty';
      resultBody.innerHTML = 'Fill in the inputs to see your result.';
      resultActions.hidden = true;
      return;
    }
    let res;
    try { res = tool.calculate(values); } catch(e){ res = null; }
    if (!res){
      resultBody.className = 'result-empty';
      resultBody.innerHTML = 'Check your inputs — overs remaining must be greater than zero.';
      resultActions.hidden = true;
      return;
    }
    if (res.error){
      resultBody.className = 'result-empty';
      resultBody.innerHTML = res.error;
      resultActions.hidden = true;
      return;
    }
    resultBody.className = '';
    resultBody.innerHTML = `
      <div class="result-main"><span class="result-figure">${res.figure}</span><span class="result-unit">${res.unit||''}</span></div>
      <div class="result-tag ${res.tag?.cls||''}"><span class="led"></span>${res.tag?.text||''}</div>
      <div class="result-sub">${res.sub||''}</div>
      <div class="result-breakdown">${(res.breakdown||[]).map(([k,val2])=>`<div><span>${k}</span><b>${val2}</b></div>`).join('')}</div>
    `;
    resultActions.hidden = false;
    resultBody.dataset.copyText = `${tool.name}: ${res.figure} ${res.unit||''} — ${(res.tag&&res.tag.text)||''}`.trim();
  }

  form.querySelectorAll('input').forEach(inp=> inp.addEventListener('input', ()=>computeAndRender(false)));
  form.onsubmit = (e)=>{ e.preventDefault(); computeAndRender(true); };

  document.getElementById('btnReset').onclick = ()=>{
    form.reset();
    computeAndRender(false);
  };
  document.getElementById('btnCopy').onclick = async ()=>{
    const text = resultBody.dataset.copyText || '';
    try { await navigator.clipboard.writeText(text); flashBtn('btnCopy','Copied!'); } catch(e){ flashBtn('btnCopy','Copy failed'); }
  };
  document.getElementById('btnShare').onclick = async ()=>{
    const text = resultBody.dataset.copyText || '';
    if (navigator.share){ try{ await navigator.share({title:'Crickbar', text}); }catch(e){} }
    else { try { await navigator.clipboard.writeText(text); flashBtn('btnShare','Link copied'); } catch(e){} }
  };

  computeAndRender(false);
  showView('view-calc');
}

function flashBtn(id, text){
  const b = document.getElementById(id);
  const old = b.textContent;
  b.textContent = text;
  setTimeout(()=> b.textContent = old, 1400);
}

/* ===================================================================
   TOURNAMENT MODE
   =================================================================== */
const tourney = {
  name:'', teams:[], ptsWin:2, ptsLoss:0, ptsDraw:1, matches:[], created:false
};

function tourneyTeamStats(name){
  return tourney.teams.find(t=>t.name===name);
}

function initTeams(count){
  tourney.teams = Array.from({length:count}, (_,i)=>({
    name:`Team ${i+1}`, m:0,w:0,l:0,nr:0,pts:0, runsFor:0, oversFor:0, runsAgainst:0, oversAgainst:0
  }));
}

function renderTeamNameInputs(){
  const box = document.getElementById('teamNameInputs');
  box.innerHTML = tourney.teams.map((t,i)=>`
    <label class="field">
      <span>Team ${i+1}</span>
      <input type="text" data-team-idx="${i}" value="${t.name}" placeholder="Team ${i+1} name">
    </label>`).join('');
  box.querySelectorAll('input').forEach(inp=>{
    inp.addEventListener('change', ()=>{
      const idx = +inp.dataset.teamIdx;
      const newName = inp.value.trim() || `Team ${idx+1}`;
      tourney.teams[idx].name = newName;
      refreshTeamSelects();
      renderPointsTable();
    });
  });
}

function refreshTeamSelects(){
  const opts = tourney.teams.map(t=>`<option value="${t.name}">${t.name}</option>`).join('');
  ['mTeamA','mTeamB','qTeam'].forEach(id=>{
    const sel = document.getElementById(id);
    const prev = sel.value;
    sel.innerHTML = opts;
    if ([...sel.options].some(o=>o.value===prev)) sel.value = prev;
  });
  // Default team B to second team if exists
  if (tourney.teams.length>1) document.getElementById('mTeamB').value = tourney.teams[1].name;
}

function renderPointsTable(){
  const body = document.getElementById('pointsTableBody');
  const rows = [...tourney.teams].map(t=>{
    const nrr = t.oversFor>0 && t.oversAgainst>0 ? (t.runsFor/t.oversFor)-(t.runsAgainst/t.oversAgainst) : 0;
    return {...t, nrr};
  }).sort((a,b)=> b.pts-a.pts || b.nrr-a.nrr);
  body.innerHTML = rows.map((t,i)=>`
    <tr>
      <td>${i+1}</td><td>${t.name}</td><td>${t.m}</td><td>${t.w}</td><td>${t.l}</td><td>${t.nr}</td>
      <td>${t.pts}</td><td>${signed(t.nrr,3)}</td>
    </tr>`).join('');
  document.getElementById('matchLogHint').textContent = tourney.matches.length
    ? `${tourney.matches.length} match${tourney.matches.length===1?'':'es'} logged.`
    : 'No matches logged yet — add a result above.';
  renderSummary(rows);
}

function renderSummary(sortedRows){
  const box = document.getElementById('tourneySummary');
  if (!sortedRows.length || sortedRows.every(t=>t.m===0)){
    box.innerHTML = `<p class="hint">Log a few results to see top teams, the qualification cut-line and the ranking chart.</p>`;
    return;
  }
  const maxPts = Math.max(...sortedRows.map(t=>t.pts), 1);
  const top = sortedRows.slice(0,3);
  const bottom = sortedRows.slice(-3).reverse();
  const cutIdx = Math.min(3, sortedRows.length) - 1; // naive "top half qualifies" style cut-line
  const cutTeam = sortedRows[cutIdx];

  box.innerHTML = `
    <div class="summary-grid">
      <div class="summary-box">
        <h4>Top teams</h4>
        ${top.map(t=>`<div class="name">${t.name} — ${t.pts} pts</div>`).join('')}
      </div>
      <div class="summary-box">
        <h4>Bottom teams</h4>
        ${bottom.map(t=>`<div class="name">${t.name} — ${t.pts} pts</div>`).join('')}
      </div>
      <div class="summary-box">
        <h4>Qualification cut-line</h4>
        <div class="name">${cutTeam ? cutTeam.name+' — '+cutTeam.pts+' pts' : '—'}</div>
        <p style="margin-top:6px;font-size:12.5px;">Approximate cut at the top-3 mark — adjust to your tournament's real qualification slot.</p>
      </div>
    </div>
    <div style="margin-top:18px;">
      ${sortedRows.map(t=>`
        <div class="bar-row">
          <span class="bar-label">${t.name}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${(t.pts/maxPts*100)||0}%"></div></div>
          <span class="bar-val">${t.pts}</span>
        </div>`).join('')}
    </div>
  `;
}

function setupTourneyEvents(){
  document.getElementById('tourneySetupForm').addEventListener('submit', e=>{
    e.preventDefault();
    tourney.name = document.getElementById('tName').value.trim() || 'My Tournament';
    const count = clamp(parseInt(document.getElementById('tTeamCount').value)||2, 2, 20);
    tourney.ptsWin = parseFloat(document.getElementById('tPtsWin').value)||2;
    tourney.ptsLoss = parseFloat(document.getElementById('tPtsLoss').value)||0;
    tourney.ptsDraw = parseFloat(document.getElementById('tPtsDraw').value)||1;
    tourney.matches = [];
    initTeams(count);
    tourney.created = true;

    document.getElementById('tourneyName').textContent = tourney.name;
    document.getElementById('tourneySetupCard').hidden = true;
    document.getElementById('tourneyDashboard').hidden = false;
    renderTeamNameInputs();
    refreshTeamSelects();
    renderPointsTable();
  });

  document.getElementById('btnEditTeams').addEventListener('click', ()=>{
    document.getElementById('teamNamesCard').scrollIntoView({behavior:'smooth', block:'center'});
  });
  document.getElementById('btnResetTourney').addEventListener('click', ()=>{
    if (!confirm('Start a new tournament? Current results will be cleared.')) return;
    tourney.created = false;
    document.getElementById('tourneySetupCard').hidden = false;
    document.getElementById('tourneyDashboard').hidden = true;
    document.getElementById('tourneySetupForm').reset();
    document.getElementById('tPtsWin').value = 2;
    document.getElementById('tPtsLoss').value = 0;
    document.getElementById('tPtsDraw').value = 1;
  });

  document.getElementById('matchForm').addEventListener('submit', e=>{
    e.preventDefault();
    const aName = document.getElementById('mTeamA').value, bName = document.getElementById('mTeamB').value;
    if (aName === bName){ alert('Pick two different teams.'); return; }
    const a = tourneyTeamStats(aName), b = tourneyTeamStats(bName);
    const aRuns = parseFloat(document.getElementById('mARuns').value)||0;
    const aOvers = oversToDecimal(document.getElementById('mAOvers').value)||0;
    const bRuns = parseFloat(document.getElementById('mBRuns').value)||0;
    const bOvers = oversToDecimal(document.getElementById('mBOvers').value)||0;
    const result = document.getElementById('mResult').value;

    a.m++; b.m++;
    a.runsFor += aRuns; a.oversFor += aOvers; a.runsAgainst += bRuns; a.oversAgainst += bOvers;
    b.runsFor += bRuns; b.oversFor += bOvers; b.runsAgainst += aRuns; b.oversAgainst += aOvers;

    if (result === 'A'){ a.w++; b.l++; a.pts += tourney.ptsWin; b.pts += tourney.ptsLoss; }
    else if (result === 'B'){ b.w++; a.l++; b.pts += tourney.ptsWin; a.pts += tourney.ptsLoss; }
    else { a.nr++; b.nr++; a.pts += tourney.ptsDraw; b.pts += tourney.ptsDraw; }

    tourney.matches.push({a:aName,b:bName,aRuns,aOvers,bRuns,bOvers,result});
    renderPointsTable();
    e.target.reset();
    refreshTeamSelects();
  });

  document.getElementById('qualForm').addEventListener('submit', e=>{
    e.preventDefault();
    const team = tourneyTeamStats(document.getElementById('qTeam').value);
    const matchesLeft = parseInt(document.getElementById('qMatchesLeft').value)||0;
    const targetPts = parseFloat(document.getElementById('qTargetPts').value)||0;
    const pointsNeeded = Math.max(targetPts - team.pts, 0);
    const maxPossible = matchesLeft * tourney.ptsWin;
    const box = document.getElementById('qualResult');

    if (pointsNeeded === 0){
      box.innerHTML = `<div class="qual-card-result"><b>${team.name}</b> has already reached ${targetPts} points — qualification target met.</div>`;
      return;
    }
    if (pointsNeeded > maxPossible){
      box.innerHTML = `<div class="qual-card-result"><b>${team.name}</b> cannot reach ${targetPts} points even by winning all ${matchesLeft} remaining matches (max possible: ${fmt(maxPossible,0)}).</div>`;
      return;
    }
    const winsNeeded = Math.ceil(pointsNeeded / tourney.ptsWin);
    const nrr = team.oversFor>0 && team.oversAgainst>0 ? (team.runsFor/team.oversFor)-(team.runsAgainst/team.oversAgainst) : 0;
    box.innerHTML = `<div class="qual-card-result">
      <b>${team.name}</b> needs at least <b>${winsNeeded}</b> more win${winsNeeded===1?'':'s'} from its remaining <b>${matchesLeft}</b> matches to reach ${targetPts} points
      (current NRR: ${signed(nrr,3)}). If results are close on points, a stronger NRR than direct rivals becomes the decider.
    </div>`;
  });
}

/* ===================================================================
   ROUTER
   =================================================================== */
function showView(id){
  document.querySelectorAll('.view').forEach(v=> v.classList.toggle('active', v.id===id));
  window.scrollTo({top:0, behavior:'instant' in window ? 'instant' : 'auto'});
}

function handleRoute(){
  const hash = location.hash || '#/';
  const parts = hash.replace('#/', '').split('/').filter(Boolean);
  document.getElementById('navLinks').classList.remove('open');

  if (parts.length === 0){ document.title='Crickbar — Smart Cricket Calculations in Seconds'; showView('view-home'); return; }
  if (parts[0] === 'tools'){ document.title='All calculators — Crickbar'; showView('view-tools'); return; }
  if (parts[0] === 'tournament'){ document.title='Tournament Mode — Crickbar'; showView('view-tournament'); return; }
  if (parts[0] === 'tool' && parts[1]){ renderCalcPage(parts[1]); return; }
  showView('view-404');
}

/* ===================================================================
   INIT
   =================================================================== */
document.addEventListener('DOMContentLoaded', ()=>{
  renderGrids();
  setupSearch();
  setupTourneyEvents();

  document.getElementById('navToggle').addEventListener('click', ()=>{
    document.getElementById('navLinks').classList.toggle('open');
  });

  window.addEventListener('hashchange', handleRoute);
  handleRoute();
});
