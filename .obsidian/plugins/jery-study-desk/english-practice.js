// A rehearsal keeps its draft and tutor conversation in this app session.
const practiceData=new WeakMap();
function practiceApp(app){
  if(!practiceData.has(app))practiceData.set(app,new Map());
  const values=practiceData.get(app);
  return {
    vault:app.vault,
    loadLocalStorage(key){return structuredClone(values.get(key)??null);},
    saveLocalStorage(key,value){if(value==null)values.delete(key);else values.set(key,structuredClone(value));}
  };
}
module.exports={practiceApp};
