#!/usr/bin/env python3
"""Builds files/www/wrthog/font.css: Roboto (OFL 1.1), Latin only, weights 400 to 700, as text."""
import sys,base64,io
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import subset
f=TTFont(sys.argv[1]);f=instancer.instantiateVariableFont(f,{'wght':(400,400,700)})
o=subset.Options();o.layout_features=['kern','liga','tnum','lnum','ccmp','locl','mark'];o.hinting=False;o.desubroutinize=True;o.name_IDs=[0,1,2,13,14];o.flavor='woff2'
s=subset.Subsetter(o);s.populate(unicodes=[*range(0x20,0x7f),*range(0xa0,0x180),0x2013,0x2014,0x2018,0x2019,0x201a,0x201c,0x201d,0x201e,0x2022,0x2026,0x2032,0x2033,0x2039,0x203a,0x20ac,0x2212]);s.subset(f)
f.flavor='woff2';b=io.BytesIO();f.save(b);d=base64.b64encode(b.getvalue()).decode()
css=f"""/* Roboto, Copyright 2011 The Roboto Project Authors (https://github.com/googlefonts/roboto-classic)
   Licensed under the SIL Open Font License, Version 1.1: https://openfontlicense.org
   Subset (Latin, weights 400-700) made by tools/font.py */
@font-face{{font-family:"Roboto Wrthog";font-style:normal;font-weight:400 700;font-display:swap;src:url(data:font/woff2;base64,{d}) format("woff2")}}
"""
open(sys.argv[2],'w').write(css);print(len(b.getvalue()),'bytes woff2',len(css),'bytes css')
