/* Convert one bounded Matt coding request to a deterministic project-scoped spec.
 * The model is a proposal source, not an authority for project selection,
 * repository names, execution permission or credit use.
 */
'use strict';
const {normalizedSpec,REGISTRY}=require('./v5-task-spec.cjs');
const directorContext=require('./director-context/recipes.cjs');
const PROJECT_FOR_DIRECTOR=Object.freeze({
 'listening-director':'listening','pokemon-director':'pokemon'
});
// Luna Intelligence Stage 1: composed by the shared Director Context Composer (same bytes when no Luna skill is
// passed; `luna` is the result of server/luna/luna-skills.cjs, Luna only, OFF by default).
function buildTaskPrompt({message,directorId,projectDescription='',memory='',luna=null}={}){
 return buildTaskContext({message,directorId,projectDescription,memory,luna}).text;
}
// The same, with the deterministic context manifest (internal tests).
function buildTaskContext({message,directorId,projectDescription='',memory='',luna=null}={}){
 if(typeof message!=='string'||message.trim().length<3||message.length>1200||
  !Object.hasOwn(PROJECT_FOR_DIRECTOR,directorId))throw Error('unsupported_task_route');
 if(luna&&directorId!=='listening-director')throw Error('luna_skills_luna_only');
 const projectId=PROJECT_FOR_DIRECTOR[directorId];
 const reg=REGISTRY[projectId];
 return directorContext.taskPlanning({directorId,reg,projectDescription,memory,message,luna});
}
function parseModelSpec(raw,context){
 if(typeof raw!=='string'||!raw.trim()||raw.length>7000)
  throw Error('invalid_model_spec');
 let parsed;
 try{parsed=JSON.parse(raw.trim())}catch(_){throw Error('invalid_model_json')}
 const projectId=PROJECT_FOR_DIRECTOR[context.directorId];
 if(!projectId||context.projectId!==projectId)throw Error('director_scope_mismatch');
 return normalizedSpec(parsed,{projectId,directorId:context.directorId});
}
function prepareTaskPlan({message,directorId,projectId,modelOutput,
 projectDescription='',memory=''}={}){
 const prompt=buildTaskPrompt({message,directorId,projectDescription,memory});
 const spec=parseModelSpec(modelOutput,{directorId,projectId});
 return Object.freeze({prompt,spec,requiresOwnerSession:true,autoStart:false});
}
module.exports=Object.freeze({PROJECT_FOR_DIRECTOR,buildTaskPrompt,buildTaskContext,
 parseModelSpec,prepareTaskPlan});
