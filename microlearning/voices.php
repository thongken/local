<?php
use local_microlearning\form\voice_form;
use local_microlearning\local\narration_service;
use local_microlearning\local\narration_workspace;
use local_microlearning\local\speech_client;

require_once(__DIR__ . '/../../config.php');

$courseid = required_param('courseid', PARAM_INT);
$context = narration_workspace::authorise($courseid);
$url = narration_workspace::setup('voices', $context);
$maxbytes = get_max_upload_file_size($CFG->maxbytes, $PAGE->course->maxbytes, speech_client::MAX_VOICE_UPLOAD_BYTES);

$error = '';
$action = data_submitted() ? optional_param('action', '', PARAM_ALPHA) : '';

if ($action === 'record') {
    $wantjson = str_contains((string)($_SERVER['HTTP_ACCEPT'] ?? ''), 'application/json');
    try {
        require_sesskey();
        $name = trim(required_param('name', PARAM_TEXT));
        $consent = optional_param('consent', 0, PARAM_BOOL);
        if (!$consent) {
            throw new moodle_exception('narrationconsentrequired', 'local_microlearning');
        }
        $file = $_FILES['recording'] ?? null;
        if (!is_array($file) || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK ||
                empty($file['tmp_name']) || !is_uploaded_file($file['tmp_name'])) {
            throw new moodle_exception('voicerecordmissing', 'local_microlearning');
        }
        if ((int)($file['size'] ?? 0) > $maxbytes) {
            throw new moodle_exception('voiceuploadlimit', 'local_microlearning');
        }
        $voiceid = narration_service::add_voice_from_filepath($context, $USER->id, $name, $file['tmp_name'], 'wav', null);
        if ($wantjson) {
            header('Content-Type: application/json; charset=utf-8');
            echo json_encode([
                'ok' => true,
                'voiceid' => $voiceid,
                'redirect' => $url->out(false),
                'message' => get_string('voicesaved', 'local_microlearning'),
            ], JSON_UNESCAPED_UNICODE);
            exit;
        }
        redirect($url, get_string('voicesaved', 'local_microlearning'));
    } catch (moodle_exception $e) {
        if ($wantjson) {
            http_response_code(422);
            header('Content-Type: application/json; charset=utf-8');
            echo json_encode(['ok' => false, 'error' => $e->getMessage()], JSON_UNESCAPED_UNICODE);
            exit;
        }
        $error = $e->getMessage();
    }
}

if ($action === 'delete') {
    require_sesskey();
    try {
        narration_service::delete_voice($context, $USER->id, required_param('voiceid', PARAM_INT));
        redirect($url, get_string('voicedeleted', 'local_microlearning'));
    } catch (moodle_exception $e) {
        $error = $e->getMessage();
    }
}

$form = new voice_form($url, ['maxbytes' => $maxbytes]);
if ($data = $form->get_data()) {
    try {
        $recording = $form->get_recording();
        if ($recording === null) {
            throw new moodle_exception('voiceformat', 'local_microlearning');
        }
        if ($recording->get_filesize() > $maxbytes) {
            throw new moodle_exception('voiceuploadlimit', 'local_microlearning');
        }
        $start = $data->start ?? '';
        narration_service::add_voice($context, $USER->id, $data->name, $recording, $start === '' ? null : (int)$start);
        $recording->delete();
        redirect($url, get_string('voicesaved', 'local_microlearning'));
    } catch (moodle_exception $e) {
        $error = $e->getMessage();
    }
}

echo $OUTPUT->header();
echo narration_workspace::tabs('voices', $courseid);
echo $OUTPUT->heading(get_string('narrationvoices', 'local_microlearning'), 2, 'mt-4');
if ($error !== '') {
    echo $OUTPUT->notification(s($error), \core\output\notification::NOTIFY_ERROR);
}

// Inline browser microphone recorder card.
echo html_writer::start_div('card mb-4', ['id' => 'ml-voice-recorder']);
echo html_writer::start_div('card-header fw-semibold');
echo get_string('voicerecordheading', 'local_microlearning');
echo html_writer::end_div();
echo html_writer::start_div('card-body');
echo html_writer::tag('p', get_string('voicerecordhelp', 'local_microlearning'), ['class' => 'text-muted small']);

echo html_writer::start_div('bg-light border rounded p-3 mb-3');
echo html_writer::tag('div', get_string('voicerecordpromptlabel', 'local_microlearning'), ['class' => 'small fw-semibold mb-1']);
echo html_writer::tag('p', get_string('voicerecordprompttext', 'local_microlearning'), ['class' => 'mb-0']);
echo html_writer::end_div();

echo html_writer::start_div('mb-3');
echo html_writer::tag('label', get_string('voicename', 'local_microlearning'),
    ['for' => 'ml-rec-name', 'class' => 'form-label fw-semibold']);
echo html_writer::empty_tag('input', [
    'type' => 'text',
    'id' => 'ml-rec-name',
    'maxlength' => 100,
    'class' => 'form-control',
    'placeholder' => get_string('voicerecordnameplaceholder', 'local_microlearning'),
]);
echo html_writer::end_div();

echo html_writer::start_div('d-flex flex-wrap align-items-center gap-2 mb-3');
echo html_writer::tag('button', get_string('voicerecordstart', 'local_microlearning'), [
    'type' => 'button',
    'id' => 'ml-rec-start',
    'class' => 'btn btn-outline-primary',
]);
echo html_writer::tag('button', get_string('voicerecordstop', 'local_microlearning'), [
    'type' => 'button',
    'id' => 'ml-rec-stop',
    'class' => 'btn btn-outline-danger',
    'disabled' => 'disabled',
]);
echo html_writer::tag('button', get_string('voicerecordreset', 'local_microlearning'), [
    'type' => 'button',
    'id' => 'ml-rec-reset',
    'class' => 'btn btn-outline-secondary',
    'hidden' => 'hidden',
]);
echo html_writer::tag('span', '00:00', ['id' => 'ml-rec-timer', 'class' => 'fw-semibold ms-1']);
echo html_writer::tag('progress', '', [
    'id' => 'ml-rec-level',
    'value' => 0,
    'max' => 100,
    'style' => 'width:120px;height:12px;',
    'aria-label' => get_string('voicerecordlevel', 'local_microlearning'),
]);
echo html_writer::end_div();

echo html_writer::tag('audio', '', [
    'id' => 'ml-rec-preview',
    'controls' => true,
    'class' => 'w-100 mb-3',
    'hidden' => 'hidden',
]);

echo html_writer::start_div('form-check mb-3');
echo html_writer::empty_tag('input', [
    'type' => 'checkbox',
    'id' => 'ml-rec-consent',
    'class' => 'form-check-input',
]);
echo html_writer::tag('label', get_string('voiceconsent', 'local_microlearning'),
    ['for' => 'ml-rec-consent', 'class' => 'form-check-label']);
echo html_writer::end_div();

echo html_writer::start_div('d-flex flex-wrap align-items-center gap-2');
echo html_writer::tag('button', get_string('voicerecordsave', 'local_microlearning'), [
    'type' => 'button',
    'id' => 'ml-rec-save',
    'class' => 'btn btn-primary',
    'disabled' => 'disabled',
]);
echo html_writer::span('', 'small', ['id' => 'ml-rec-status', 'role' => 'status']);
echo html_writer::end_div();
echo html_writer::end_div();
echo html_writer::end_div();

// Existing file upload form.
echo $OUTPUT->heading(get_string('voiceuploadheading', 'local_microlearning'), 3, 'h5 mt-4');
echo html_writer::tag('p', get_string('narrationvoiceshelp', 'local_microlearning', display_size($maxbytes, 0)));
$form->display();

$voices = narration_service::voices($courseid, $USER->id);
echo $OUTPUT->heading(get_string('voicemylist', 'local_microlearning'), 2, 'mt-5');
if (!$voices) {
    echo html_writer::tag('p', get_string('voiceemptylist', 'local_microlearning'));
}
foreach ($voices as $voice) {
    echo html_writer::start_div('card mb-3');
    echo html_writer::start_div('card-body');
    echo $OUTPUT->heading(s($voice->name), 3, 'h5');
    $audio = moodle_url::make_pluginfile_url($context->id, 'local_microlearning', narration_service::SAMPLE_AREA,
        $voice->id, '/', narration_service::SAMPLE_FILENAME);
    echo html_writer::tag('audio', '', ['src' => $audio->out(false), 'preload' => 'metadata', 'controls' => true, 'class' => 'w-100 mb-2']);
    $delete = new moodle_url($url, ['action' => 'delete', 'voiceid' => $voice->id, 'sesskey' => sesskey()]);
    $button = new \core\output\single_button($delete, get_string('delete'), 'post');
    $button->add_confirm_action(get_string('voicedeleteconfirm', 'local_microlearning'));
    echo $OUTPUT->render($button);
    echo html_writer::end_div() . html_writer::end_div();
}

$recstrings = json_encode([
    'unsupported' => get_string('voicerecordunsupported', 'local_microlearning'),
    'denied' => get_string('voicerecorddenied', 'local_microlearning'),
    'recording' => get_string('voicerecordrecording', 'local_microlearning'),
    'ready' => get_string('voicerecordready', 'local_microlearning'),
    'tooshort' => get_string('voicetooshort', 'local_microlearning'),
    'nameinvalid' => get_string('voicenameinvalid', 'local_microlearning'),
    'consentrequired' => get_string('narrationconsentrequired', 'local_microlearning'),
    'saving' => get_string('voicerecordsaving', 'local_microlearning'),
    'failed' => get_string('voicepreparefailed', 'local_microlearning'),
], JSON_UNESCAPED_UNICODE);

echo html_writer::script(
    '(function(){' .
    'var postUrl=' . json_encode($url->out(false)) . ';' .
    'var sesskey=' . json_encode(sesskey()) . ';' .
    'var str=' . $recstrings . ';' .
    'var startBtn=document.getElementById("ml-rec-start");' .
    'var stopBtn=document.getElementById("ml-rec-stop");' .
    'var resetBtn=document.getElementById("ml-rec-reset");' .
    'var saveBtn=document.getElementById("ml-rec-save");' .
    'var nameEl=document.getElementById("ml-rec-name");' .
    'var consentEl=document.getElementById("ml-rec-consent");' .
    'var timerEl=document.getElementById("ml-rec-timer");' .
    'var levelEl=document.getElementById("ml-rec-level");' .
    'var previewEl=document.getElementById("ml-rec-preview");' .
    'var statusEl=document.getElementById("ml-rec-status");' .
    'var ctx=null,stream=null,source=null,processor=null,chunks=[],sampleRate=44100,totalSamples=0;' .
    'var recording=false,recordedBlob=null,recordedSec=0,objectUrl=null,tickTimer=null,startedAt=0;' .
    'var MAX_SECONDS=60;' .
    'function setStatus(msg,isErr){statusEl.textContent=msg;statusEl.className=isErr?"small text-danger":"small text-muted";}' .
    'function fmt(s){var m=Math.floor(s/60),r=Math.floor(s%60);return String(m).padStart(2,"0")+":"+String(r).padStart(2,"0");}' .
    'function syncSaveState(){saveBtn.disabled=!(recordedBlob&&recordedSec>=3&&nameEl.value.trim()!==""&&consentEl.checked&&!recording);}' .
    'function encodeWav(buffers,sr){' .
    '  var length=0;for(var i=0;i<buffers.length;i++){length+=buffers[i].length;}' .
    '  var out=new ArrayBuffer(44+length*2);var view=new DataView(out);' .
    '  function ws(off,s){for(var j=0;j<s.length;j++){view.setUint8(off+j,s.charCodeAt(j));}}' .
    '  ws(0,"RIFF");view.setUint32(4,36+length*2,true);ws(8,"WAVE");ws(12,"fmt ");' .
    '  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);' .
    '  view.setUint32(24,sr,true);view.setUint32(28,sr*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);' .
    '  ws(36,"data");view.setUint32(40,length*2,true);' .
    '  var offset=44;' .
    '  for(var b=0;b<buffers.length;b++){' .
    '    var ch=buffers[b];' .
    '    for(var k=0;k<ch.length;k++){' .
    '      var v=Math.max(-1,Math.min(1,ch[k]));' .
    '      view.setInt16(offset,v<0?v*0x8000:v*0x7FFF,true);offset+=2;' .
    '    }' .
    '  }' .
    '  return new Blob([out],{type:"audio/wav"});' .
    '}' .
    'function cleanupStream(){' .
    '  if(tickTimer){window.clearInterval(tickTimer);tickTimer=null;}' .
    '  if(processor){try{processor.disconnect();}catch(e){} processor.onaudioprocess=null;processor=null;}' .
    '  if(source){try{source.disconnect();}catch(e){} source=null;}' .
    '  if(stream){stream.getTracks().forEach(function(t){t.stop();});stream=null;}' .
    '  if(ctx){try{ctx.close();}catch(e){} ctx=null;}' .
    '  levelEl.value=0;' .
    '}' .
    'function stopRecording(){' .
    '  if(!recording){return;}' .
    '  recording=false;' .
    '  cleanupStream();' .
    '  startBtn.disabled=false;stopBtn.disabled=true;' .
    '  recordedSec=totalSamples/sampleRate;' .
    '  timerEl.textContent=fmt(recordedSec);' .
    '  if(recordedSec<3){' .
    '    recordedBlob=null;previewEl.hidden=true;resetBtn.hidden=true;' .
    '    setStatus(str.tooshort,true);syncSaveState();return;' .
    '  }' .
    '  recordedBlob=encodeWav(chunks,sampleRate);' .
    '  if(objectUrl){URL.revokeObjectURL(objectUrl);}' .
    '  objectUrl=URL.createObjectURL(recordedBlob);' .
    '  previewEl.src=objectUrl;previewEl.hidden=false;resetBtn.hidden=false;' .
    '  setStatus(str.ready,false);syncSaveState();' .
    '}' .
    'if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){' .
    '  startBtn.disabled=true;setStatus(str.unsupported,true);return;' .
    '}' .
    'startBtn.addEventListener("click",function(){' .
    '  chunks=[];totalSamples=0;recordedBlob=null;recordedSec=0;previewEl.hidden=true;resetBtn.hidden=true;' .
    '  var constraints={audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:1}};' .
    '  navigator.mediaDevices.getUserMedia(constraints).catch(function(){' .
    '    return navigator.mediaDevices.getUserMedia({audio:true});' .
    '  }).then(function(mediaStream){' .
    '    stream=mediaStream;' .
    '    var AudioCtx=window.AudioContext||window.webkitAudioContext;' .
    '    ctx=new AudioCtx();sampleRate=ctx.sampleRate||44100;' .
    '    source=ctx.createMediaStreamSource(stream);' .
    '    processor=ctx.createScriptProcessor(4096,1,1);' .
    '    processor.onaudioprocess=function(ev){' .
    '      if(!recording){return;}' .
    '      var input=ev.inputBuffer.getChannelData(0);' .
    '      chunks.push(new Float32Array(input));' .
    '      totalSamples+=input.length;' .
    '      var sum=0;for(var i=0;i<input.length;i++){sum+=input[i]*input[i];}' .
    '      var rms=Math.sqrt(sum/input.length);' .
    '      levelEl.value=Math.min(100,Math.round(rms*350));' .
    '      if(totalSamples/sampleRate>=MAX_SECONDS){stopRecording();}' .
    '    };' .
    '    var mute=ctx.createGain();mute.gain.value=0;' .
    '    source.connect(processor);processor.connect(mute);mute.connect(ctx.destination);' .
    '    recording=true;startedAt=Date.now();' .
    '    startBtn.disabled=true;stopBtn.disabled=false;syncSaveState();' .
    '    setStatus(str.recording,false);' .
    '    tickTimer=window.setInterval(function(){timerEl.textContent=fmt((Date.now()-startedAt)/1000);},250);' .
    '  }).catch(function(){setStatus(str.denied,true);});' .
    '});' .
    'stopBtn.addEventListener("click",stopRecording);' .
    'resetBtn.addEventListener("click",function(){' .
    '  chunks=[];totalSamples=0;recordedBlob=null;recordedSec=0;' .
    '  if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null;}' .
    '  previewEl.removeAttribute("src");previewEl.hidden=true;resetBtn.hidden=true;' .
    '  timerEl.textContent="00:00";setStatus("",false);syncSaveState();' .
    '});' .
    'nameEl.addEventListener("input",syncSaveState);' .
    'consentEl.addEventListener("change",syncSaveState);' .
    'saveBtn.addEventListener("click",function(){' .
    '  var name=nameEl.value.trim();' .
    '  if(!name||name.length>100){setStatus(str.nameinvalid,true);return;}' .
    '  if(!consentEl.checked){setStatus(str.consentrequired,true);return;}' .
    '  if(!recordedBlob||recordedSec<3){setStatus(str.tooshort,true);return;}' .
    '  saveBtn.disabled=true;startBtn.disabled=true;setStatus(str.saving,false);' .
    '  var fd=new FormData();' .
    '  fd.append("action","record");fd.append("sesskey",sesskey);' .
    '  fd.append("name",name);fd.append("consent","1");' .
    '  fd.append("recording",recordedBlob,"mic_recording.wav");' .
    '  window.fetch(postUrl,{method:"POST",body:fd,credentials:"same-origin",headers:{"Accept":"application/json"}})' .
    '    .then(function(r){return r.json().then(function(d){return {ok:r.ok,data:d};});})' .
    '    .then(function(res){' .
    '      if(res.ok&&res.data&&res.data.ok){window.location.href=res.data.redirect||postUrl;return;}' .
    '      setStatus((res.data&&res.data.error)||str.failed,true);startBtn.disabled=false;syncSaveState();' .
    '    })' .
    '    .catch(function(){setStatus(str.failed,true);startBtn.disabled=false;syncSaveState();});' .
    '});' .
    '})();'
);

echo $OUTPUT->footer();
