import {STORAGE_KEY, recipe, readSavedWorkflows, writeRecipes} from './workflows.mjs?v=workflow-resilience-1';
import {loadResources, addStep, moveStep, validateStack, relevantFields, retainRelevantContext, searchCommands, dataFlow, compilePrompt, copyPreview} from './compiler.mjs';

const $ = id => document.getElementById(id);
const state = {commands: [], policy: null, ids: [], context: {}};
let copying = false;
const labels = {audience: 'Audience', tone: 'Tone', constraints: 'Constraints', criteria: 'Review criteria', evidence: 'Evidence', as_of_date: 'As-of date'};
const hints = {audience: 'Who is this for?', tone: 'For example: warm, direct, or formal', constraints: 'What must stay the same or be avoided?', criteria: 'What requirements should the audit check?', evidence: 'Paste supporting sources or excerpts. A link alone is not checked evidence.', as_of_date: 'Optional date for time-sensitive claims'};
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function announce(text, error = false) {
  $('stack-status').textContent = text;
  $('stack-status').classList.toggle('error', error);
}
function renderCommands() {
  const matches = searchCommands(state.commands, $('search').value).filter(c => !$('category').value || c.category === $('category').value);
  $('search-count').textContent = `${matches.length} of ${state.commands.length} commands · choose any to add`;
  $('command-list').replaceChildren();
  if (!matches.length) $('command-list').append(element('p', 'No matching commands. Try a name or a simpler outcome, such as “explain” or “evidence”.', 'empty'));
  matches.forEach(c => {
    const selected = state.ids.includes(c.id);
    const card = element('article', undefined, `command-card${selected ? ' selected' : ''}`);
    const top = element('div', undefined, 'command-top');
    top.append(element('h3', c.name));
    const button = element('button', selected ? 'Added' : 'Add', 'add-button');
    button.id = `add-${c.id}`;
    button.setAttribute('aria-label', `${selected ? 'Already added' : 'Add'} ${c.name}`);
    button.disabled = selected;
    button.addEventListener('click', () => {
      try {
        state.ids = addStep(state.ids, c.id, state.commands);
        renderSelection();
        announce(`${c.name} added as step ${state.ids.length}.`);
        $(`details-${c.id}`).focus();
      } catch (error) { announce(error.message, true); }
    });
    top.append(button);
    const badges = element('div', undefined, 'badges');
    badges.append(element('span', c.stack.role === 'interactive' ? 'Interactive · use alone' : c.category, 'badge'));
    const details = element('details');
    // Search includes these fields: reveal them so matches are explainable.
    details.open = Boolean($('search').value.trim());
    const summary = element('summary', 'Changes, preserves & needs');
    summary.id = `details-${c.id}`;
    details.append(summary);
    const dl = element('dl');
    for (const [title, text] of [['Changes', c.changes], ['Preserves', c.preserves], ['Requires', 'Working material'], ['Optional context', c.inputs.optional.map(k => labels[k] ?? 'Goal').join(', ')], ['Behavior', c.stack.role === 'interactive' ? 'Asks one question at a time in your AI tool; use alone.' : c.stack.role === 'transform' ? 'Transform: rewrites the working material.' : 'Review: adds a report without rewriting the material.'], ['Version', c.version]]) {
      dl.append(element('dt', title), element('dd', text));
    }
    details.append(dl);
    card.append(top, element('p', c.product_interpretation), badges, details);
    $('command-list').append(card);
  });
}
function renderStack() {
  $('stack-list').replaceChildren();
  $('stack-empty').hidden = state.ids.length > 0;
  $('step-count').textContent = `${state.ids.length} / 5`;
  state.ids.forEach((id, index) => {
    const c = state.commands.find(c => c.id === id);
    const li = element('li', undefined, 'stack-item');
    const name = element('div', undefined, 'stack-name');
    name.append(element('span', `${index + 1}.`, 'stack-index'), element('span', c.name), element('span', c.stack.role === 'interactive' ? 'Interactive' : c.stack.role === 'transform' ? 'Transform' : 'Review', 'stack-role'));
    const actions = element('div', undefined, 'stack-actions');
    for (const [offset, symbol, direction] of [[-1, '↑', 'up'], [1, '↓', 'down']]) {
      const b = element('button', symbol);
      b.id = `${direction}-${id}`;
      b.setAttribute('aria-label', `Move ${c.name} ${direction}`);
      b.disabled = index + offset < 0 || index + offset >= state.ids.length;
      b.addEventListener('click', () => {
        state.ids = moveStep(state.ids, index, offset);
        renderSelection();
        announce(`${c.name} moved to step ${index + offset + 1}.`);
        const next = $(`${direction}-${id}`);
        (next.disabled ? $(`remove-${id}`) : next).focus();
      });
      actions.append(b);
    }
    const remove = element('button', 'Remove');
    remove.id = `remove-${id}`; remove.setAttribute('aria-label', `Remove ${c.name}`);
    remove.addEventListener('click', () => {
      state.ids = state.ids.filter(value => value !== id);
      const retained = retainRelevantContext(state.context, validateStack(state.ids, state.commands, false));
      const cleared = Object.keys(state.context).filter(key => !(key in retained) && state.context[key]);
      state.context = retained;
      renderSelection(); announce(`${c.name} removed.${cleared.length ? ' Cleared unused context: ' + cleared.map(key => labels[key]).join(', ') + '.' : ''}`);
      const neighbor = state.ids[Math.min(index, state.ids.length - 1)];
      (neighbor ? $(`remove-${neighbor}`) : $(`add-${id}`) ?? $('search')).focus();
    });
    actions.append(remove); li.append(name, actions); $('stack-list').append(li);
  });
  const chosen = validateStack(state.ids, state.commands, false);
  $('flow-wrap').hidden = !chosen.length; $('flow-list').replaceChildren();
  for (const f of dataFlow(chosen)) {
    const li = element('li');
    li.append(element('strong', `${f.step}. ${f.name}`), element('span', `${f.input} → ${f.output}. ${f.replacesMaterial ? 'This becomes the next step’s material.' : 'The material stays unchanged.'}`));
    $('flow-list').append(li);
  }
}
function renderContext() {
  const fields = relevantFields(validateStack(state.ids, state.commands, false));
  $('context-wrap').hidden = !fields.length;
  $('context-fields').replaceChildren();
  for (const key of fields) {
    const wrap = element('div');
    const label = element('label', labels[key]); label.htmlFor = `context-${key}`;
    const input = element(key === 'as_of_date' ? 'input' : 'textarea');
    input.id = `context-${key}`;
    if (key === 'as_of_date') input.type = 'date'; else input.rows = key === 'evidence' ? 4 : 2;
    input.value = state.context[key] ?? '';
    input.setAttribute('aria-describedby', `help-${key}`);
    input.addEventListener('input', () => { state.context[key] = input.value; updatePreview(); });
    const hint = element('p', hints[key], 'hint'); hint.id = `help-${key}`;
    wrap.append(label, input, hint); $('context-fields').append(wrap);
  }
}
function updatePreview() {
  $('copy-status').textContent = ''; $('copy-status').classList.remove('error');
  try {
    const prompt = compilePrompt({commands: state.commands, policy: state.policy, ids: state.ids, material: $('material').value, goal: $('goal').value, context: state.context});
    // This readonly field is the single source of truth for copying and downloading.
    $('preview').value = prompt;
    $('validation').textContent = 'Ready to copy. Review the full prompt below.';
    $('validation').classList.add('ready');
    $('material').setAttribute('aria-invalid', 'false');
    $('copy').disabled = copying;
    if ($('download')) $('download').disabled = false;
  } catch (error) {
    $('preview').value = '';
    $('validation').textContent = error.message;
    $('validation').classList.remove('ready');
    $('material').setAttribute('aria-invalid', String(state.ids.length > 0 && !$('material').value.trim()));
    $('copy').disabled = true;
    if ($('download')) $('download').disabled = true;
  }
  $('character-count').textContent = `${$('preview').value.length.toLocaleString()} characters`;
}
function renderSelection() { renderCommands(); renderStack(); renderContext(); updatePreview(); }

const noteKeys = ['task', 'worked', 'nextTime'];
function workflowNotes() { return Object.fromEntries(noteKeys.map(k => [k, $('workflow-'+k).value])); }
function showWorkflowSummary() {
  const value = $('saved-workflows').value;
  const r = value === '' ? null : saved[Number(value)];
  const titles = {task: 'Used for', worked: 'What worked', nextTime: 'Next time'};
  $('saved-summary').hidden = !r;
  $('saved-summary').textContent = r ? noteKeys.filter(k => r.notes?.[k]).map(k => titles[k]+': '+r.notes[k]).join('\n') || 'No notes saved yet.' : '';
}
let saved = [];
let unavailableSaved = [];
let savingAvailable = true;
function workflowStatus(message, error=false) {
  $('workflow-status').textContent=message;
  $('workflow-status').classList.toggle('error',error);
}
// Keeps the chosen workflow selected, by exact name, when the list is redrawn.
function showSaved() {
  const chosen=$('saved-workflows').value===''?null:$('saved-workflows').selectedOptions[0].textContent;
  $('saved-workflows').replaceChildren(new Option(saved.length ? 'Choose a workflow' : 'No saved workflows',''));
  saved.forEach((r,i)=>$('saved-workflows').append(new Option(r.name,String(i))));
  const at=chosen===null?-1:saved.findIndex(r=>r.name===chosen);
  $('saved-workflows').value=at<0?'':String(at);
  $('load-workflow').disabled=at<0; $('delete-workflow').disabled=at<0; showWorkflowSummary();
  $('remove-hidden-workflows').hidden=!unavailableSaved.length;
}
// Re-read storage right before every write so a save, delete or removal made in
// another tab is not silently overwritten by this tab's older copy of the list.
function refreshSaved() {
  try { ({usable: saved, unavailable: unavailableSaved} = readSavedWorkflows(window.localStorage,state.commands)); showSaved(); return true; }
  catch { workflowStatus('Saved workflows changed in another tab and could not be read. Nothing was changed. Reload this page to continue.',true); return false; }
}
// While a confirm box is open this tab may not see another tab's save yet. Let the browser catch up before re-reading.
function catchUp() { return new Promise(resolve=>setTimeout(resolve)); }
function hasDraft() { return Object.values(workflowNotes()).some(Boolean) || state.ids.length || $('material').value || $('goal').value || Object.values(state.context).some(Boolean); }
function resetDraft() {
  state.ids=[]; state.context={};
  for (const id of ['material','goal','search','category','workflow-name',...noteKeys.map(k=>'workflow-'+k)]) $(id).value='';
  renderSelection(); announce('');
}
for (const button of document.querySelectorAll('.help-toggle')) {
  button.addEventListener('click',()=>{
    const panel=$(button.getAttribute('aria-controls'));
    panel.hidden=!panel.hidden;
    button.setAttribute('aria-expanded',String(!panel.hidden));
  });
}
$('start-over').addEventListener('click',()=>{
  if (hasDraft() && !window.confirm('Clear your current commands, goal, material, context and unsaved workflow notes? Saved workflows will remain.')) return;
  resetDraft(); $('workspace-status').textContent='Workspace cleared. Saved workflows are unchanged.'; $('goal').focus();
});
$('try-example').addEventListener('click',()=>{
  if (hasDraft() && !window.confirm('Replace this draft with a fictional example? Unsaved inputs and workflow notes will be cleared.')) return;
  resetDraft(); state.ids=['specificity'];
  $('goal').value='Make this proposal actionable without inventing missing details.';
  $('material').value='We should replace customer onboarding calls with an automated checklist. We have not tested it or asked customers for feedback.';
  renderSelection(); $('workspace-status').textContent='Fictional example loaded. Edit it or copy the prompt to your AI tool.'; $('material').focus();
});
$('save-workflow').addEventListener('click',async ()=>{
  if (!savingAvailable) return;
  try {
    const r=recipe($('workflow-name').value,state.ids,state.commands,workflowNotes());
    const key=r.name.toLowerCase();
    if (!refreshSaved()) return;
    if (unavailableSaved.some(x=>String(x.name??'').toLowerCase()===key)) throw new Error('a hidden saved workflow already uses that name. Choose another name.');
    const existing=saved.findIndex(x=>x.name.toLowerCase()===key);
    if (existing>=0) {
      if (!window.confirm('Replace the saved workflow “'+saved[existing].name+'”?')) return;
      await catchUp();
    }
    if (!refreshSaved()) return;
    if (unavailableSaved.some(x=>String(x.name??'').toLowerCase()===key)) throw new Error('a hidden saved workflow already uses that name. Choose another name.');
    const at=saved.findIndex(x=>x.name.toLowerCase()===key);
    const next=[...saved]; if(at>=0) next[at]=r; else next.push(r);
    saved=writeRecipes(window.localStorage,next,state.commands,unavailableSaved); showSaved();
    workflowStatus('Saved “'+r.name+'”. Commands, order and optional notes were saved. Working material, goal and context were not saved.');
  } catch(error) { workflowStatus('Could not save: '+error.message,true); }
});
$('saved-workflows').addEventListener('change',()=>{
  const empty=$('saved-workflows').value==='';
  $('load-workflow').disabled=empty; $('delete-workflow').disabled=empty; showWorkflowSummary();
});
$('load-workflow').addEventListener('click',()=>{
  const r=saved[Number($('saved-workflows').value)]; if (!r) return;
  if (hasDraft() && !window.confirm('Load “'+r.name+'” with fresh inputs? Your current material, goal, context and unsaved workflow notes will be cleared.')) return;
  resetDraft(); state.ids=r.steps.map(s=>s.id); $('workflow-name').value=r.name; noteKeys.forEach(k => $('workflow-'+k).value=r.notes?.[k]??''); renderSelection();
  workflowStatus('Loaded “'+r.name+'”. Add fresh material and context.'); $('material').focus();
});
$('remove-hidden-workflows').addEventListener('click',async ()=>{
  const n=unavailableSaved.length; if (!n || !savingAvailable) return;
  if (!window.confirm('Permanently remove '+n+(n===1?' hidden saved workflow':' hidden saved workflows')+' that can no longer be loaded? Your other saved workflows and your current draft will stay.')) return;
  await catchUp();
  try {
    if (!refreshSaved()) return;
    const removed=unavailableSaved.length;
    if (!removed) { showSaved(); workflowStatus('Hidden workflows were already removed in another tab. Your other saved workflows were kept.'); return; }
    saved=writeRecipes(window.localStorage,saved,state.commands,[]); unavailableSaved=[]; showSaved(); $('saved-workflows').focus();
    workflowStatus('Removed '+removed+(removed===1?' hidden workflow.':' hidden workflows.')+' Your other saved workflows were kept.');
  }
  catch(error) { workflowStatus('Could not remove hidden workflows: '+error.message,true); }
});
$('delete-workflow').addEventListener('click',async ()=>{
  const index=Number($('saved-workflows').value); const r=saved[index]; if (!r) return;
  if (!window.confirm('Delete saved workflow “'+r.name+'”? Your current draft will stay.')) return;
  await catchUp();
  try {
    if (!refreshSaved()) return;
    // Exact name, so older data holding both "Plan" and "plan" loses only the one chosen.
    const at=saved.findIndex(x=>x.name===r.name);
    if (at<0) { showSaved(); workflowStatus('“'+r.name+'” was already deleted in another tab. Your other saved workflows were kept.'); return; }
    saved=writeRecipes(window.localStorage,saved.filter((_,i)=>i!==at),state.commands,unavailableSaved); showSaved(); workflowStatus('Workflow deleted.');
  }
  catch(error) { workflowStatus('Could not delete: '+error.message,true); }
});

$('search').addEventListener('input', renderCommands);
$('category').addEventListener('change', renderCommands);
$('goal').addEventListener('input', updatePreview);
$('material').addEventListener('input', updatePreview);
$('download')?.addEventListener('click', () => {
  const prompt = $('preview').value;
  if (!prompt) return;
  let url;
  const link = document.createElement('a');
  try {
    url = URL.createObjectURL(new Blob([prompt], {type: 'text/plain;charset=utf-8'}));
    link.href = url;
    link.download = 'jigbench-prompt.txt';
    document.body.append(link);
    link.click();
    $('copy-status').textContent = 'Download requested: jigbench-prompt.txt. The file contains the complete preview.';
    $('copy-status').classList.remove('error');
  } catch {
    $('copy-status').textContent = 'Download could not start. Use Copy complete prompt or copy the preview manually.';
    $('copy-status').classList.add('error');
  } finally {
    link.remove();
    // Allow the browser time to consume the download before releasing its URL.
    if (url) setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
});
$('copy').addEventListener('click', async () => {
  copying = true; $('copy').disabled = true;
  try {
    const copied = await copyPreview($('preview'), navigator.clipboard?.writeText?.bind(navigator.clipboard));
    $('copy-status').textContent = copied === $('preview').value ? 'Copied. Ready for your AI tool—paste your prompt there to get started.' : 'The previous preview was copied. Copy again for your latest changes.';
    $('copy-status').classList.remove('error');
  } catch {
    $('copy-status').textContent = 'Copy failed. Select the preview and use your keyboard’s copy shortcut.';
    $('copy-status').classList.add('error'); $('preview').focus(); $('preview').select();
  } finally { copying = false; $('copy').disabled = !$('preview').value; }
});
try {
  const resources = await loadResources(window.fetch.bind(window));
  state.commands = resources.commands; state.policy = resources.policy;
  $('workspace').hidden = false; $('load-status').hidden = true; renderSelection();
  try {
    ({usable: saved, unavailable: unavailableSaved} = readSavedWorkflows(window.localStorage,state.commands)); showSaved();
    if (unavailableSaved.length) workflowStatus(unavailableSaved.length+(unavailableSaved.length===1?' saved workflow could not be loaded':' saved workflows could not be loaded')+', usually because a command changed since it was saved. Hidden workflows stay in this browser’s storage until you choose Remove hidden workflows. Your other workflows work normally.');
  }
  catch { savingAvailable=false; $('save-workflow').disabled=true; workflowStatus('Saved workflows are unavailable in this browser, or contain incompatible data. Your existing storage has not been changed. You can still build and copy prompts.',true); }
  // Keep the list current when another tab saves, deletes or removes workflows.
  window.addEventListener('storage',event=>{
    if (!savingAvailable || (event.key!==null && event.key!==STORAGE_KEY)) return;
    refreshSaved();
  });
} catch (error) {
  $('load-status').textContent = `${error.message} Reload this page to try again.`;
  $('load-status').classList.add('error');
}

// The hero uses the same tested example action as the workspace.
document.getElementById("hero-example").addEventListener("click", () => {
  document.getElementById("try-example").click();
  document.getElementById("goal-heading").scrollIntoView({block: "start"});
});
