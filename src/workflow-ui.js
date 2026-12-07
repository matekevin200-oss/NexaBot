const {ticketOptions,BASE_TICKET_TYPES}=require('./workflow-options');
function ticketOptionsFromForm(form,current={},validRole=()=>null) {
  if(!form.has('tickets_advanced_present'))return ticketOptions(current);
  const parse=(raw,keys)=>String(raw||'').split(/\r?\n/).map(line=>{const split=line.indexOf('|');return split>0?{[keys[0]]:line.slice(0,split).trim(),[keys[1]]:line.slice(split+1).trim()}:null;}).filter(Boolean);
  return ticketOptions({
    maxOpenPerUser:form.get('ticket_max_open'),
    panelChannelTypes:current.panelChannelTypes,
    openingTitle:form.has('ticket_opening_present')?form.get('ticket_opening_title'):current.openingTitle,
    openingText:form.has('ticket_opening_present')?form.get('ticket_opening_text'):current.openingText,
    openingProfile:form.has('ticket_opening_present')?form.has('ticket_opening_profile'):current.openingProfile,
    allowCreatorClose:form.has('ticket_creator_close'),allowCreatorReopen:form.has('ticket_creator_reopen'),
    requireCloseReason:form.has('ticket_require_reason'),transcriptOnClose:form.has('ticket_transcript'),ratingEnabled:form.has('ticket_rating'),
    agentRoleIds:form.getAll('ticket_agent_roles').map(validRole).filter(Boolean),customTypes:parse(form.get('ticket_custom_types'),['key','label']),
    questions:[1,2].map(index=>({label:form.get('ticket_question_'+index),required:form.has('ticket_question_'+index+'_required')})),
    typeForms:String(form.get('ticket_type_forms')||'').split(/\r?\n/).map(line=>{const parts=line.split('|').map(value=>value.trim());return parts.length>=3?{key:parts[0],subjectLabel:parts[1],contentLabel:parts[2],questions:parts.slice(3,5).filter(Boolean).map(label=>({label,required:true}))}:null;}).filter(Boolean),
    quickReplies:parse(form.get('ticket_quick_replies'),['title','content']),
    slaHours:Object.fromEntries(['urgent','high','normal','low'].map(priority=>[priority,form.get('ticket_sla_'+priority)]))
  });
}
function ticketAdvancedFields(input,guild,escape) {
  const options=ticketOptions(input),checked=(name,label,value)=>`<label class="switch"><input type="checkbox" name="${name}"${value?' checked':''}><span>${label}</span></label>`;
  const roleOptions=[...(guild?.roles?.cache?.values()||[])].filter(role=>role.id!==guild.id&&!role.managed).map(role=>`<option value="${escape(role.id)}"${options.agentRoleIds.includes(role.id)?' selected':''}>${escape(role.name)}</option>`).join('');
  return `<input type="hidden" name="tickets_advanced_present" value="1"><section class="card section" style="margin-top:16px"><h3>Részletes ticketbeállítások</h3><div style="padding-top:8px"><h3>Ügykezelési lehetőségek</h3><div class="field-grid"><div><label>Aktív Discord-ticketek száma tagonként</label><input type="number" name="ticket_max_open" min="1" max="10" value="${options.maxOpenPerUser}"></div><div class="notice">A webes felületen nincs felhasználónkénti aktív ticketlimit.</div><div><label>További ticket-ügyintéző rangok • Ctrl+kattintás</label><select name="ticket_agent_roles" multiple size="5">${roleOptions}</select></div><input type="hidden" name="ticket_custom_types" value="${escape(options.customTypes.map(item=>item.key+'|'+item.label).join('\n'))}"></div><div class="module-grid">${checked('ticket_creator_close','A létrehozó lezárhatja',options.allowCreatorClose)}${checked('ticket_creator_reopen','A létrehozó újranyithatja',options.allowCreatorReopen)}${checked('ticket_require_reason','Kötelező lezárási indok',options.requireCloseReason)}${checked('ticket_transcript','Automatikus transcript',options.transcriptOnClose)}${checked('ticket_rating','Ügyfélértékelés',options.ratingEnabled)}</div><h3>Válaszidők és gyors válaszok</h3><div class="field-grid">${[['urgent','Sürgős'],['high','Magas'],['normal','Normál'],['low','Alacsony']].map(([priority,title])=>`<div><label>${title} ügy első válaszának célideje • óra</label><input type="number" name="ticket_sla_${priority}" min="1" max="168" value="${options.slaHours[priority]}"></div>`).join('')}<div class="span2"><label>Gyors válaszok • cím|szöveg, soronként egy</label><textarea name="ticket_quick_replies" rows="5" maxlength="16000">${escape(options.quickReplies.map(item=>item.title+'|'+item.content).join('\n'))}</textarea></div></div></div></section>`;
}
module.exports={ticketOptionsFromForm,ticketAdvancedFields,BASE_TICKET_TYPES};
