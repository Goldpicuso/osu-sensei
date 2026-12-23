#!/bin/sh
# Hoja de contacto de una toma: sh hoja09.sh h snpick → shots/hoja-h-snpick.jpg
D=rec09/$1/$2; N=$(ls $D/*.jpg | wc -l); S=$(( N / 9 + 1 )); W=$([ $1 = h ] && echo 640 || echo 330)
ffmpeg -loglevel error -y -framerate 30 -i $D/f_%05d.jpg -vf "select='not(mod(n,$S))',scale=$W:-1,tile=$([ $1 = h ] && echo 3x3 || echo 9x1)" -frames:v 1 -update 1 shots/hoja-$1-$2.jpg
