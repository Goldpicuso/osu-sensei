#!/bin/sh
# Graba las tomas del trailer 0.9 de a tres a la vez. Uso: sh grabar-09.sh h|v [tomas...]
O=$1; shift; T="${*:-snpick sntries sesiones warm nivel plan aim favs mods bpm fondo}"
uno() { # Sesiones se graba el 16/10/2026: 26 partidas reales y el aviso de descanso
  if [ "$2" = sesiones ]; then export NOW=1792196800155; fi
  node record-09.mjs $1 $2 > out/rec09-$1-$2.log 2>&1; echo "$1 $2: salida $? $(tail -1 out/rec09-$1-$2.log | cut -c1-140)"; rm -rf out/perfil09-$1-$2*
}
n=0; for t in $T; do uno $O $t & n=$((n+1)); [ $((n % 3)) = 0 ] && wait; done; wait
