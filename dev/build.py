# Rebuilds ../index.html (the one file the site serves) from the parts in src/. Run: python3 dev/build.py
import os
here=os.path.dirname(os.path.abspath(__file__));src=lambda n:open(os.path.join(here,'src',n),encoding='utf-8').read()
css=src('style.css')+'\n'+src('extra.css').strip()
head='<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="color-scheme" content="dark">\n<title>CodeCast — move code between laptops with sound</title>\n<style>\n'+css+'\n</style>\n</head>\n'
core=src('core.js').replace("if(typeof module!=='undefined')module.exports=CodeCastCore;\n","").rstrip()+"\nif(typeof module!=='undefined')module.exports=CodeCastCore;"
out=head+src('body.html')+'<script id="codecast-core">\n'+core+'\n</script>\n<script id="codecast-ui">\n'+src('ui.js')+'</script>\n</body>\n</html>\n'
open(os.path.join(here,'..','index.html'),'w',encoding='utf-8').write(out)
print('index.html rebuilt,',len(out.encode()),'bytes')
