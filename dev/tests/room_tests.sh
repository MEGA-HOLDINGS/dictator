#!/bin/bash
# Plays the sample code through 69 simulated rooms and decodes each one. Needs node and python3 with numpy.
# Usage: bash dev/tests/room_tests.sh      (takes about 15 minutes on 4 cores)
cd "$(dirname "$0")"; export CORE=../src/core.js W=$(mktemp -d)
for sp in fast normal safe; do node send.js $CORE small.txt $sp $W/clean_$sp.wav >/dev/null; done
run(){ sp=$1; snr=$2; rt=$3; drr=$4; dr=$5; osr=$6; g=$7; ex=$8; seed=$9; f=$W/r_${sp}_$RANDOM$RANDOM.wav
 python3 degrade.py $W/clean_$sp.wav $f $snr $rt $dr $osr $g $seed drr=$drr $ex >/dev/null
 r=$(node receive.js $CORE $f); rm -f $f
 echo "$sp noise=${snr}dB($ex) echo=${rt}s direct=${drr}dB drift=${dr}ppm mic=${osr}Hz gain=$g -> $(echo $r | python3 summ.py)"; }
export -f run
{ for sp in fast normal safe; do for snr in 15 5 0; do for c in "0.3 6" "0.6 3" "0.8 0"; do set -- $c; for ex in none babble; do echo "$sp $snr $1 $2 -250 44100 0.25 $ex 7"; done; done; done; done
  for sp in fast normal safe; do echo "$sp -5 0.6 3 300 48000 0.25 babble 11"; echo "$sp -5 0.8 0 300 48000 0.25 none 11"; echo "$sp 5 0.5 3 300 16000 0.25 babble 11"; echo "$sp 10 0.4 3 -300 48000 0.01 none 11"; echo "$sp 10 1.2 -3 0 48000 0.25 babble 11"; done
} | xargs -P 8 -L1 bash -c 'run "$@"' _ | sort | tee $W/results.txt
echo "verified in one play: $(grep -c 'verified=True' $W/results.txt) of $(wc -l < $W/results.txt)"; rm -rf $W
