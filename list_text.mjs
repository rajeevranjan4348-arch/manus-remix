import ts from 'typescript';
import fs from 'fs';
import path from 'path';
function walk(dir, out=[]){
  for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    if(e.name==='node_modules') continue;
    const p=path.join(dir,e.name);
    if(e.isDirectory()) walk(p,out); else if(/\.tsx$/.test(e.name)) out.push(p);
  } return out;
}
const files=walk('src').sort();
for(const file of files){
  const src=fs.readFileSync(file,'utf8');
  const sf=ts.createSourceFile(file,src,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const lineOf=n=>sf.getLineAndCharacterOfPosition(n.getStart()).line+1;
  function visit(node){
    if(ts.isJsxText(node)){
      const t=node.getText(sf).replace(/\s+/g,' ').trim();
      if(t.length>=28){
        // find parent tag name
        let p=node.parent, tag='?';
        if(p && ts.isJsxElement(p)) tag=p.openingElement.tagName.getText(sf);
        else if(p && ts.isJsxSelfClosingElement(p)) tag=p.tagName.getText(sf);
        else if(p && ts.isJsxFragment(p)) tag='fragment';
        console.log(`${file}:${lineOf(node)} [${tag}] ${t}`);
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(sf);
}
