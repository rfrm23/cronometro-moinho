cd /tmp/claude-0/-home-user/603a26c5-eb0c-5dcc-97dd-cb9e4905fbcb/scratchpad
(DSP=/tmp/claude-0/-home-user/603a26c5-eb0c-5dcc-97dd-cb9e4905fbcb/scratchpad/dsp_run2.mjs node act3.mjs '{}' '{"contFrom":3}' '{"contFrom":3,"contMin":-21.5}' '{"contFrom":3,"contBlock":true}' > cont/act.txt 2>&1) &
(for p in '{"contFrom":3}' '{"contFrom":3,"contMin":-21.5}' '{"contFrom":3,"contBlock":true}'; do echo "### $p"; NOSYN=1 node stress.mjs dsp_run2.mjs /home/user/cronometro-moinho-dados "$p" 2>&1 | grep -v "^ "; done > cont/stress.txt 2>&1) &
(G=6,3,0,-3,-6,-9 node distancia.mjs /home/user/cronometro-moinho-dados dsp_v036c.mjs > cont/dist_base.txt 2>&1; for p in '{"contFrom":3}' '{"contFrom":3,"contMin":-21.5}' '{"contFrom":3,"contBlock":true}'; do G=6,3,0,-3,-6,-9 P="$p" node distancia.mjs /home/user/cronometro-moinho-dados dsp_run2.mjs 2>&1; done > cont/dist.txt 2>&1) &
(cd estudo && for p in '{"contFrom":3}' '{"contFrom":3,"contMin":-21.5}'; do echo "### $p"; DSPF=dsp_run2.mjs P="$p" OUT=/tmp/claude-0/-home-user/603a26c5-eb0c-5dcc-97dd-cb9e4905fbcb/scratchpad/cont/ev_$(echo $p | tr -dc '0-9').json node recolha.mjs; done > /tmp/claude-0/-home-user/603a26c5-eb0c-5dcc-97dd-cb9e4905fbcb/scratchpad/cont/rec.txt 2>&1) &
wait
echo fim > cont/fim
