#!/bin/bash
# Turbo mode at close range (laptops side by side up to about 1 m apart): plays the sample code once through each
# simulated room with turbo2 (fastest) and turbo1 (half speed, sturdier) and decodes it. Needs node and python3 with numpy.
# Usage: bash dev/tests/turbo_rooms.sh
cd "$(dirname "$0")"; export CORE=../src/core.js W=$(mktemp -d)
for sp in turbo2 turbo1; do node send.js $CORE small.txt $sp $W/clean_$sp.wav >/dev/null; done
run(){ sp=$1; snr=$2; rt=$3; drr=$4; dr=$5; osr=$6; g=$7; ex=$8; seed=$9; f=$W/r_${sp}_$RANDOM$RANDOM.wav
 python3 degrade.py $W/clean_$sp.wav $f $snr $rt $dr $osr $g $seed drr=$drr $ex >/dev/null
 r=$(node receive.js $CORE $f); rm -f $f
 echo "$sp noise=${snr}dB($ex) echo=${rt}s direct=${drr}dB drift=${dr}ppm mic=${osr}Hz gain=$g seed=$seed -> $(echo $r | python3 summ.py)"; }
export -f run
{ for sp in turbo2 turbo1; do for snr in 30 20 15 10; do for c in "0.2 15" "0.4 10" "0.6 6" "0.8 3" "1.0 0"; do set -- $c; for ex in none babble; do
    echo "$sp $snr $1 $2 -250 44100 0.25 $ex $((snr+${#ex}))"; done; done; done
  for dr in -300 300; do for osr in 48000 16000; do echo "$sp 20 0.4 10 $dr $osr 0.25 babble 5"; echo "$sp 15 0.6 6 $dr $osr 0.02 none 6"; done; done; done
} | xargs -P 4 -L1 bash -c 'run "$@"' _ | sort | tee $W/results.txt
for sp in turbo2 turbo1; do echo "$sp verified in one play: $(grep "^$sp" $W/results.txt | grep -c 'verified=True') of $(grep -c "^$sp" $W/results.txt)"; done; rm -rf $W
