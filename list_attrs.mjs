import ts from 'typescript';
import fs from 'fs';
import path from 'path';
const ATTRS=['description','helperText','subtitle','subtext','caption','hint','note','details','detail','body','text','message','explainer','helper','info','content','footerText'];
function walk(dir,out=[]){for(const e of fs.readdirSync(dir,{withFileTypes:true})){if(e.name==='node_modules')continue;const p=path.join(dir,e.name);if(e.isDirectory())walk(p,out);else if(/\.tsx$/.test(e.name))out.push(p);}return out;}
for(const file of walk('src').sort()){
  const src=fs.readFileSync(file,'utf8');
  const sf=ts.createSourceFile(file,src,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const lineOf=n=>sf.getLineAndCharacterOfPosition(n.getStart()).line+1;
  function visit(node){
    if(ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer)){
      const name=node.name.getText(sf);
      const val=node.initializer.text.trim();
      if(val.length>=28 && /description|helper|subtitle|subtext|caption|hint|note|detail|body|text|message|explainer|info|content/i.test(name)){
        console.log(`${file}:${lineOf(node)} [@${name}] ${val}`);
      }
    }
    // object literal props that look like desc fields, only inside JSX attr initializers / arrays in tsx? Keep limited: property assignments with those names and long string
    if(ts.isPropertyAssignment(node) && ts.isStringLiteral(node.initializer)){
      const name=node.name.getText(sf);
      const val=node.initializer.text.trim();
      if(val.length>=40 && /^(description|desc|subtitle|subtext|caption|hint|note|details|detail|helperText|help|body|explainer|info)$/i.test(name)){
        console.log(`${file}:${lineOf(node)} [prop:${name}] ${val}`);
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(sf);
}
