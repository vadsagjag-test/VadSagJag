/* Locale selection is independent of the database and backup contents. */
const languageKey='VadSagJag.language';
const validLanguageChoice=value=>['auto','sv','en'].includes(value);
function loadLanguageChoice(){try{const value=localStorage.getItem(languageKey);return validLanguageChoice(value)?value:'auto'}catch{return 'auto'}}
let languageChoice=loadLanguageChoice();
function chooseLanguage(choice,deviceLanguages){
 if(choice==='sv'||choice==='en')return choice;
 for(const tag of deviceLanguages||[]){const base=String(tag).toLowerCase().split(/[-_]/)[0];if(base==='sv'||base==='en')return base}
 return 'en';
}
function uiLanguage(){const device=typeof navigator==='undefined'?[]:[...(navigator.languages||[]),navigator.language];return chooseLanguage(languageChoice,device)}
function uiLocale(){return uiLanguage()==='sv'?'sv-SE':'en-GB'}
function t(key,params={}){
 const dictionaries=globalThis.VSG_LANGUAGE_FILES||{};
 const message=dictionaries[uiLanguage()]?.[key]??dictionaries.sv?.[key]??key;
 return message.replace(/\{([a-zA-Z0-9_]+)\}/g,(all,k)=>Object.hasOwn(params,k)?String(params[k]):all);
}
function saveLanguageChoice(choice){
 if(!validLanguageChoice(choice))return false;
 languageChoice=choice;
 try{localStorage.setItem(languageKey,choice);return true}catch{return false}
}
