<?php
namespace local_microlearning\form;

defined('MOODLE_INTERNAL') || die();

use local_microlearning\local\speech_client;

require_once($CFG->libdir . '/formslib.php');

/** One-step form to upload course material, choose or upload a voice, and prepare a lecture draft for review. */
class quick_lecture_form extends \moodleform {
    public const UPLOAD_VOICE_OPTION = '__upload__';

    protected function definition(): void {
        $form = $this->_form;
        $coreai = !empty($this->_customdata['coreai']);
        $voices = $this->_customdata['voices'] ?? [];
        $voices[self::UPLOAD_VOICE_OPTION] = get_string('quicklectureuploadvoice', 'local_microlearning');
        $sections = $this->_customdata['sections'] ?? [0 => get_string('general')];
        $maxvoicebytes = (int)($this->_customdata['maxvoicebytes'] ?? speech_client::MAX_VOICE_UPLOAD_BYTES);

        $form->addElement('hidden', 'requestkey');
        $form->setType('requestkey', PARAM_ALPHANUM);
        $form->setDefault('requestkey', bin2hex(random_bytes(16)));

        $form->addElement('text', 'title', get_string('narrationtitle', 'local_microlearning'), [
            'maxlength' => 200,
            'placeholder' => get_string('quicklecturetitleplaceholder', 'local_microlearning'),
        ]);
        $form->setType('title', PARAM_TEXT);

        $form->addElement('filepicker', 'document', get_string('narrationdocument', 'local_microlearning'), null, [
            'accepted_types' => array_map(static fn($kind) => '.' . $kind, speech_client::DOCUMENT_FORMATS),
            'maxbytes' => speech_client::MAX_DOCUMENT_BYTES,
        ]);
        $form->addRule('document', null, 'required', null, 'client');

        $form->addElement('select', 'voice', get_string('narrationvoice', 'local_microlearning'), $voices);

        $form->addElement('filepicker', 'voicesample', get_string('quicklecturevoicesample', 'local_microlearning'), null, [
            'accepted_types' => array_map(static fn($kind) => '.' . $kind, speech_client::VOICE_UPLOAD_FORMATS),
            'maxbytes' => $maxvoicebytes,
        ]);
        $form->hideIf('voicesample', 'voice', 'neq', self::UPLOAD_VOICE_OPTION);

        $form->addElement('text', 'voicename', get_string('voicename', 'local_microlearning'), [
            'maxlength' => 100,
            'placeholder' => get_string('quicklecturevoicenameplaceholder', 'local_microlearning'),
        ]);
        $form->setType('voicename', PARAM_TEXT);
        $form->hideIf('voicename', 'voice', 'neq', self::UPLOAD_VOICE_OPTION);

        $form->addElement('text', 'voicestart', get_string('voicestart', 'local_microlearning'), [
            'inputmode' => 'numeric',
            'maxlength' => 8,
        ]);
        $form->setType('voicestart', PARAM_RAW_TRIMMED);
        $form->addHelpButton('voicestart', 'voicestart', 'local_microlearning');
        $form->hideIf('voicestart', 'voice', 'neq', self::UPLOAD_VOICE_OPTION);

        if ($coreai) {
            $form->addElement('advcheckbox', 'useai', get_string('quicklectureuseai', 'local_microlearning'),
                get_string('quicklectureuseai_desc', 'local_microlearning'));
            $form->setDefault('useai', 1);
        } else {
            $form->addElement('hidden', 'useai', 0);
            $form->setType('useai', PARAM_INT);
        }

        $form->addElement('advcheckbox', 'autopublish', get_string('quicklectureautopublish', 'local_microlearning'),
            get_string('quicklectureautopublish_desc', 'local_microlearning'));
        $form->setDefault('autopublish', 1);

        $form->addElement('select', 'sectionnum', get_string('quicklecturesection', 'local_microlearning'), $sections);
        $form->hideIf('sectionnum', 'autopublish', 'eq', 0);

        $this->add_action_buttons(false, get_string('quicklectureprepare', 'local_microlearning'));
    }

    public function validation($data, $files): array {
        $errors = parent::validation($data, $files);
        if (($data['voice'] ?? '') === self::UPLOAD_VOICE_OPTION) {
            if ($this->get_voice_recording() === null) {
                $errors['voicesample'] = get_string('quicklecturevoicerequired', 'local_microlearning');
            }
            $start = trim((string)($data['voicestart'] ?? ''));
            if ($start !== '' && !preg_match('/\A[0-9]{1,8}\z/', $start)) {
                $errors['voicestart'] = get_string('voicestartinvalid', 'local_microlearning');
            }
        }
        return $errors;
    }

    public function get_voice_recording(): ?\stored_file {
        $files = $this->get_draft_files('voicesample');
        return $files ? reset($files) : null;
    }
}
