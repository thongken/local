<?php
namespace local_microlearning\local;

defined('MOODLE_INTERNAL') || die();

use local_microlearning\task\generate_narration;

/** Creates course-owned narration jobs, syncs synthesis state, and stores audio files. */
class narration_service {
    public const JOBS = 'local_microlearning_narrjobs';
    public const VOICES = 'local_microlearning_voices';
    public const AUDIO_AREA = 'narration';
    public const AUDIO_FILENAME = 'narration.wav';
    public const SAMPLE_AREA = 'voice';
    public const SAMPLE_FILENAME = 'sample.wav';
    public const PRESETS = [
        'default' => '',
        'minhquan' => 'Minh Quân',
        'maianh' => 'Mai Anh',
        'adam' => 'Adam',
        'aihan' => 'Ái Hân',
    ];

    private const ENGINE_JOB_PREFIX = 'engine_job_';
    private const ENGINE_PROGRESS_PREFIX = 'engine_prog_';
    private const PERMANENT_ERRORS = [
        'scriptlimit', 'voicenotfound', 'voiceformat', 'speechauth', 'speechurlinvalid',
        'narrationwavlimit', 'speechgenerationfailed',
    ];

    public static function voices(int $courseid, int $userid): array {
        global $DB;
        return $DB->get_records(self::VOICES, ['courseid' => $courseid, 'userid' => $userid], 'name, id');
    }

    public static function choices(int $courseid, int $userid): array {
        $choices = [];
        foreach (array_keys(self::PRESETS) as $preset) {
            $key = $preset === 'default' ? 'narrationdefaultvoice' : 'narrationvoice' . $preset;
            $choices[$preset] = get_string($key, 'local_microlearning');
        }
        foreach (self::voices($courseid, $userid) as $voice) {
            $choices['custom:' . $voice->id] = get_string('narrationcustomvoice', 'local_microlearning', $voice->name);
        }
        return $choices;
    }

    public static function jobs(int $courseid, int $userid, int $page, int $perpage = 15): array {
        global $DB;
        return $DB->get_records(self::JOBS, ['courseid' => $courseid, 'userid' => $userid],
            'timecreated DESC, id DESC', 'id, voiceid, title, status, errorcode, timemodified', $page * $perpage, $perpage);
    }

    public static function job(int $courseid, int $userid, int $id): ?\stdClass {
        return self::owned(self::JOBS, $courseid, $userid, $id, false);
    }

    public static function count_jobs(int $courseid, int $userid): int {
        global $DB;
        return $DB->count_records(self::JOBS, ['courseid' => $courseid, 'userid' => $userid]);
    }

    public static function add_voice(
        \context_course $context,
        int $userid,
        string $name,
        \stored_file $recording,
        ?int $start = null,
    ): int {
        $name = trim($name);
        if ($name === '' || \core_text::strlen($name) > 100) {
            throw new \moodle_exception('voicenameinvalid', 'local_microlearning');
        }
        $sample = speech_client::prepare_voice($recording, $start);
        return self::store_voice_sample($context, $userid, $name, $sample);
    }

    public static function add_voice_from_filepath(
        \context_course $context,
        int $userid,
        string $name,
        string $filepath,
        string $kind = 'wav',
        ?int $start = null,
    ): int {
        $name = trim($name);
        if ($name === '' || \core_text::strlen($name) > 100) {
            throw new \moodle_exception('voicenameinvalid', 'local_microlearning');
        }
        $sample = speech_client::prepare_voice_path($filepath, $kind, $start);
        return self::store_voice_sample($context, $userid, $name, $sample);
    }

    private static function store_voice_sample(\context_course $context, int $userid, string $name, string $sample): int {
        global $DB;
        $lock = self::workspace_lock($context->instanceid, $userid);
        try {
            $transaction = $DB->start_delegated_transaction();
            $id = (int)$DB->insert_record(self::VOICES, [
                'courseid' => $context->instanceid, 'userid' => $userid, 'name' => $name, 'timecreated' => time(),
            ]);
            get_file_storage()->create_file_from_string(
                self::file_record($context->id, $userid, self::SAMPLE_AREA, $id, self::SAMPLE_FILENAME), $sample
            );
            $transaction->allow_commit();
            return $id;
        } catch (\Exception $error) {
            if (isset($transaction)) {
                $transaction->rollback($error);
            }
            throw $error;
        } finally {
            $lock->release();
        }
    }

    public static function delete_voice(\context_course $context, int $userid, int $id): void {
        global $DB;
        $courseid = $context->instanceid;
        $lock = self::workspace_lock($courseid, $userid);
        try {
            self::owned(self::VOICES, $courseid, $userid, $id);
            if ($DB->record_exists_select(self::JOBS, 'voiceid = :voiceid AND status IN (:queued, :running)',
                    ['voiceid' => $id, 'queued' => 'queued', 'running' => 'running'])) {
                throw new \moodle_exception('voicebusy', 'local_microlearning');
            }
            $transaction = $DB->start_delegated_transaction();
            get_file_storage()->delete_area_files($context->id, 'local_microlearning', self::SAMPLE_AREA, $id);
            $DB->delete_records(self::VOICES, ['id' => $id]);
            $transaction->allow_commit();
        } catch (\Exception $error) {
            if (isset($transaction)) {
                $transaction->rollback($error);
            }
            throw $error;
        } finally {
            $lock->release();
        }
    }

    public static function clean_script(string $script): string {
        $script = preg_replace('/^\h*---\h*$/mu', '', str_replace(["\r\n", "\r"], "\n", $script));
        return trim($script ?? '');
    }

    public static function enqueue(
        int $courseid,
        int $userid,
        \stdClass $data,
        ?int $autopublishsection = null,
        ?array $deckslides = null,
        string $draftkey = '',
    ): int {
        global $DB;
        $title = trim($data->title);
        $script = self::clean_script($data->script);
        if ($title === '' || \core_text::strlen($title) > 200 || $script === '' ||
                \core_text::strlen($script) > speech_client::MAX_SCRIPT ||
                !preg_match('/\A[a-f0-9]{32}\z/D', $data->requestkey)) {
            throw new \moodle_exception('scriptlimit', 'local_microlearning');
        }
        $lock = self::workspace_lock($courseid, $userid);
        $created = false;
        try {
            $owner = ['courseid' => $courseid, 'userid' => $userid, 'requestkey' => $data->requestkey];
            if ($id = $DB->get_field(self::JOBS, 'id', $owner)) {
                return (int)$id;
            }
            $voiceid = 0;
            $preset = '';
            if (preg_match('/\Acustom:([1-9][0-9]*)\z/D', $data->voice, $matches)) {
                $voiceid = (int)$matches[1];
                self::owned(self::VOICES, $courseid, $userid, $voiceid);
            } else if (array_key_exists($data->voice, self::PRESETS)) {
                $preset = self::PRESETS[$data->voice];
            } else {
                throw new \moodle_exception('voicenotfound', 'local_microlearning');
            }
            $transaction = $DB->start_delegated_transaction();
            $id = (int)$DB->insert_record(self::JOBS, $owner + [
                'title' => $title, 'script' => $script, 'voiceid' => $voiceid, 'preset' => $preset,
                'status' => 'queued', 'errorcode' => '', 'timecreated' => time(), 'timemodified' => time(),
            ]);
            if ($deckslides !== null && count($deckslides) > 0) {
                $context = \context_course::instance($courseid);
                slide_deck::save_job_deck($context, $userid, $id, $draftkey, $deckslides);
            }
            if ($autopublishsection !== null) {
                course_publisher::set_auto_publish_section($id, $autopublishsection);
            }
            self::queue_task($id);
            $transaction->allow_commit();
            $created = true;
        } catch (\Exception $error) {
            if (isset($transaction)) {
                $transaction->rollback($error);
            }
            throw $error;
        } finally {
            $lock->release();
        }

        if ($created) {
            // Dispatch immediately to the speech engine so synthesis starts without waiting for Moodle cron.
            try {
                self::sync_job($id);
            } catch (\Throwable) {
                // Keep job queued for retry on page refresh or Moodle cron.
            }
        }
        return $id;
    }

    public static function retry(int $courseid, int $userid, int $id): void {
        global $DB;
        $lock = self::job_lock($id);
        try {
            $job = self::owned(self::JOBS, $courseid, $userid, $id);
            if ($job->status !== 'failed') {
                return;
            }
            $workspace = self::workspace_lock($courseid, $userid);
            try {
                if ($job->voiceid) {
                    self::owned(self::VOICES, $courseid, $userid, $job->voiceid);
                }
                $transaction = $DB->start_delegated_transaction();
                self::set_remote_job_id($id, null);
                self::set_job_progress($id, null);
                self::set_status($id, 'queued');
                self::queue_task($id);
                $transaction->allow_commit();
            } catch (\Exception $error) {
                if (isset($transaction)) {
                    $transaction->rollback($error);
                }
                throw $error;
            } finally {
                $workspace->release();
            }
        } finally {
            $lock->release();
        }
        try {
            self::sync_job($id);
        } catch (\Throwable) {
            // Job remains queued for next sync or cron run.
        }
    }

    public static function delete(\context_course $context, int $userid, int $id): void {
        global $DB;
        $lock = self::job_lock($id);
        try {
            self::owned(self::JOBS, $context->instanceid, $userid, $id);
            $remoteid = self::get_remote_job_id($id);
            $transaction = $DB->start_delegated_transaction();
            $storage = get_file_storage();
            $storage->delete_area_files($context->id, 'local_microlearning', self::AUDIO_AREA, $id);
            $storage->delete_area_files($context->id, 'local_microlearning', course_publisher::PUBLISHED_AREA, $id);
            slide_deck::delete_job_deck($context->id, $id);
            self::set_remote_job_id($id, null);
            self::set_job_progress($id, null);
            course_publisher::clear_job_publish_meta($id);
            $DB->delete_records(self::JOBS, ['id' => $id]);
            $transaction->allow_commit();
            if ($remoteid !== '') {
                speech_client::delete_job($remoteid);
            }
        } catch (\Exception $error) {
            if (isset($transaction)) {
                $transaction->rollback($error);
            }
            throw $error;
        } finally {
            $lock->release();
        }
    }

    /**
     * Synchronize one job with the speech engine without blocking on long synthesis.
     * Submits queued jobs immediately, downloads completed WAVs, and auto-publishes when scheduled.
     */
    public static function sync_job(int $id, int $lockwait = 2): ?\stdClass {
        global $DB;
        $lock = self::try_job_lock($id, $lockwait);
        if (!$lock) {
            return $DB->get_record(self::JOBS, ['id' => $id]) ?: null;
        }
        $wav = null;
        $segpaths = [];
        try {
            $job = $DB->get_record(self::JOBS, ['id' => $id]);
            if (!$job) {
                return null;
            }
            $context = \context_course::instance($job->courseid, IGNORE_MISSING);
            if ($job->status === 'done') {
                if ($context) {
                    self::maybe_auto_publish($context, $job);
                }
                return $job;
            }
            if ($job->status === 'failed') {
                return $job;
            }
            $user = \core_user::get_user($job->userid);
            if (!$context || !$user || $user->deleted || $user->suspended ||
                    !has_capability(narration_workspace::CAPABILITY, $context, $job->userid)) {
                self::set_remote_job_id($id, null);
                self::set_job_progress($id, null);
                self::set_status($id, 'failed', 'narrationpermission');
                return $DB->get_record(self::JOBS, ['id' => $id]) ?: null;
            }

            $remoteid = self::get_remote_job_id($id);
            if ($remoteid === '') {
                $sample = self::load_voice_sample($context, $job);
                if ($sample === false) {
                    self::set_status($id, 'failed', 'voicenotfound');
                    return $DB->get_record(self::JOBS, ['id' => $id]) ?: null;
                }
                $deck = slide_deck::load_deck($context, $id, slide_deck::DECK_AREA);
                $segments = null;
                if ($deck && !empty($deck['slides'])) {
                    $segments = array_map(
                        static fn($s) => trim((string)($s['script'] ?? '')),
                        $deck['slides']
                    );
                }
                try {
                    $remoteid = speech_client::create_job($job->script, $job->preset, $sample, $segments);
                    self::set_remote_job_id($id, $remoteid);
                    if ($segments !== null) {
                        self::set_job_progress($id, ['done' => 0, 'total' => count($segments)]);
                    }
                    self::set_status($id, 'running');
                } catch (\moodle_exception $error) {
                    if (in_array($error->errorcode, self::PERMANENT_ERRORS, true)) {
                        self::set_status($id, 'failed', $error->errorcode);
                    }
                }
                return $DB->get_record(self::JOBS, ['id' => $id]) ?: null;
            }

            try {
                $state = speech_client::job_status($remoteid);
            } catch (\moodle_exception $error) {
                if ($error->errorcode === 'narrationnotfound') {
                    // Speech service restarted while job was active; re-queue cleanly.
                    self::set_remote_job_id($id, null);
                    self::set_job_progress($id, null);
                    self::set_status($id, 'queued');
                } else if (in_array($error->errorcode, self::PERMANENT_ERRORS, true)) {
                    self::set_remote_job_id($id, null);
                    self::set_job_progress($id, null);
                    self::set_status($id, 'failed', $error->errorcode);
                }
                return $DB->get_record(self::JOBS, ['id' => $id]) ?: null;
            }

            if ($state['status'] === 'queued' || $state['status'] === 'running') {
                if (!empty($state['progress'])) {
                    self::set_job_progress($id, $state['progress']);
                }
                if ($job->status !== 'running') {
                    self::set_status($id, 'running');
                }
                return $DB->get_record(self::JOBS, ['id' => $id]) ?: null;
            }

            if ($state['status'] === 'failed') {
                self::set_remote_job_id($id, null);
                self::set_job_progress($id, null);
                self::set_status($id, 'failed', $state['error'] ?: 'speechgenerationfailed');
                speech_client::delete_job($remoteid);
                return $DB->get_record(self::JOBS, ['id' => $id]) ?: null;
            }

            if ($state['status'] === 'done') {
                $reqdir = make_request_directory();
                $wav = $reqdir . '/narration.wav';
                try {
                    speech_client::download_job_audio($remoteid, $wav);
                    foreach ($state['timings'] as $timing) {
                        if (!is_array($timing) || empty($timing['has_audio'])) {
                            continue;
                        }
                        $segidx = (int)($timing['index'] ?? -1);
                        if ($segidx < 0) {
                            continue;
                        }
                        $segdest = $reqdir . '/slide_' . ($segidx + 1) . '.wav';
                        speech_client::download_job_segment($remoteid, $segidx, $segdest);
                        $segpaths[$segidx] = $segdest;
                    }
                } catch (\moodle_exception $error) {
                    if ($error->errorcode === 'narrationnotfound') {
                        self::set_remote_job_id($id, null);
                        self::set_job_progress($id, null);
                        self::set_status($id, 'queued');
                    } else if (in_array($error->errorcode, self::PERMANENT_ERRORS, true)) {
                        self::set_remote_job_id($id, null);
                        self::set_job_progress($id, null);
                        self::set_status($id, 'failed', $error->errorcode);
                    }
                    return $DB->get_record(self::JOBS, ['id' => $id]) ?: null;
                }

                $stored = self::store_completed_wav($context, $job, $wav, $state['timings'], $segpaths);
                self::set_remote_job_id($id, null);
                self::set_job_progress($id, null);
                speech_client::delete_job($remoteid);
                if ($stored) {
                    $updated = $DB->get_record(self::JOBS, ['id' => $id]);
                    if ($updated) {
                        self::maybe_auto_publish($context, $updated);
                    }
                    return $updated ?: null;
                }
            }
            return $DB->get_record(self::JOBS, ['id' => $id]) ?: null;
        } finally {
            if ($wav !== null && is_file($wav)) {
                unlink($wav);
            }
            foreach ($segpaths as $path) {
                if (is_file($path)) {
                    unlink($path);
                }
            }
            $lock->release();
        }
    }

    /** Sync all queued/running jobs and pending auto-publishes for a user in a course. */
    public static function sync_active_jobs(int $courseid, int $userid): void {
        global $DB;
        $active = $DB->get_records_select(
            self::JOBS,
            'courseid = :courseid AND userid = :userid AND status IN (:queued, :running)',
            ['courseid' => $courseid, 'userid' => $userid, 'queued' => 'queued', 'running' => 'running'],
            'timecreated ASC',
            'id'
        );
        foreach ($active as $job) {
            self::sync_job((int)$job->id, 0);
        }
        $recentdone = $DB->get_records(
            self::JOBS,
            ['courseid' => $courseid, 'userid' => $userid, 'status' => 'done'],
            'timemodified DESC',
            'id',
            0,
            10
        );
        foreach ($recentdone as $job) {
            if (course_publisher::get_auto_publish_section((int)$job->id) !== null) {
                self::sync_job((int)$job->id, 0);
            }
        }
    }

    /** Execute a job to completion (used by Moodle adhoc task runner and CLI smoke tests). */
    public static function process(int $id): void {
        $deadline = time() + 1800;
        while (time() < $deadline) {
            $job = self::sync_job($id, 10);
            if (!$job || in_array($job->status, ['done', 'failed'], true)) {
                return;
            }
            if ($job->status === 'queued' && self::get_remote_job_id($id) === '') {
                // Async job submission did not succeed; fall back once to direct synthesis.
                self::process_direct($id);
                return;
            }
            usleep(500000);
        }
        self::set_status($id, 'failed', 'speechunavailable');
    }

    public static function publish_job(\context_course $context, int $userid, int $jobid, int $sectionnum): int {
        $job = self::owned(self::JOBS, $context->instanceid, $userid, $jobid);
        if ($job->status !== 'done') {
            throw new \moodle_exception('narrationnotfound', 'local_microlearning');
        }
        return course_publisher::publish_narration($context, $job, $sectionnum);
    }

    public static function purge_owner(int $courseid, int $contextid, int $userid): void {
        global $DB;
        $lock = self::workspace_lock($courseid, $userid);
        try {
            $storage = get_file_storage();
            $conditions = ['courseid' => $courseid, 'userid' => $userid];
            foreach ($DB->get_fieldset_select(self::JOBS, 'id', 'courseid = :courseid AND userid = :userid', $conditions) as $id) {
                $jobid = (int)$id;
                $storage->delete_area_files($contextid, 'local_microlearning', self::AUDIO_AREA, $jobid);
                $storage->delete_area_files($contextid, 'local_microlearning', course_publisher::PUBLISHED_AREA, $jobid);
                slide_deck::delete_job_deck($contextid, $jobid);
                self::set_remote_job_id($jobid, null);
                self::set_job_progress($jobid, null);
                course_publisher::clear_job_publish_meta($jobid);
            }
            $DB->delete_records(self::JOBS, $conditions);

            foreach ($DB->get_fieldset_select(self::VOICES, 'id', 'courseid = :courseid AND userid = :userid', $conditions) as $id) {
                $storage->delete_area_files($contextid, 'local_microlearning', self::SAMPLE_AREA, (int)$id);
            }
            $DB->delete_records(self::VOICES, $conditions);
        } finally {
            $lock->release();
        }
    }

    public static function purge_course(int $courseid, int $contextid): void {
        global $DB;
        $users = [];
        foreach ([self::JOBS, self::VOICES] as $table) {
            $users = array_merge($users, $DB->get_fieldset_select($table, 'DISTINCT userid', 'courseid = ?', [$courseid]));
        }
        foreach (array_unique($users) as $userid) {
            self::purge_owner($courseid, $contextid, (int)$userid);
        }
    }

    public static function course_deleted(\core\event\course_deleted $event): void {
        self::purge_course($event->courseid, $event->contextid);
    }

    private static function process_direct(int $id): void {
        global $DB;
        $lock = self::job_lock($id, 10);
        $wav = null;
        try {
            $job = $DB->get_record(self::JOBS, ['id' => $id]);
            if (!$job || !in_array($job->status, ['queued', 'running'], true)) {
                return;
            }
            $context = \context_course::instance($job->courseid, IGNORE_MISSING);
            $user = \core_user::get_user($job->userid);
            if (!$context || !$user || $user->deleted || $user->suspended ||
                    !has_capability(narration_workspace::CAPABILITY, $context, $job->userid)) {
                self::set_status($id, 'failed', 'narrationpermission');
                return;
            }
            self::set_status($id, 'running');
            $sample = self::load_voice_sample($context, $job);
            if ($sample === false) {
                self::set_status($id, 'failed', 'voicenotfound');
                return;
            }
            try {
                $wav = make_request_directory() . '/narration.wav';
                speech_client::synthesize($job->script, $job->preset, $sample, $wav);
            } catch (\moodle_exception $error) {
                self::set_status($id, 'failed', $error->errorcode);
                return;
            }
            if (self::store_completed_wav($context, $job, $wav)) {
                $updated = $DB->get_record(self::JOBS, ['id' => $id]);
                if ($updated) {
                    self::maybe_auto_publish($context, $updated);
                }
            }
        } finally {
            if ($wav !== null && is_file($wav)) {
                unlink($wav);
            }
            $lock->release();
        }
    }

    /** @return string|null|false WAV binary string, null for preset voice, false if custom voice is missing. */
    private static function load_voice_sample(\context_course $context, \stdClass $job): string|null|false {
        if (empty($job->voiceid)) {
            return null;
        }
        $voice = self::owned(self::VOICES, (int)$job->courseid, (int)$job->userid, (int)$job->voiceid, false);
        $file = $voice ? get_file_storage()->get_file(
            $context->id,
            'local_microlearning',
            self::SAMPLE_AREA,
            (int)$voice->id,
            '/',
            self::SAMPLE_FILENAME
        ) : false;
        return $file ? $file->get_content() : false;
    }

    private static function store_completed_wav(
        \context_course $context,
        \stdClass $job,
        string $wav,
        array $timings = [],
        array $segpaths = [],
    ): bool {
        global $DB;
        $storage = get_file_storage();
        // Privacy requests and course removal can delete the job during synthesis.
        $workspace = self::workspace_lock((int)$job->courseid, (int)$job->userid);
        try {
            if (!$DB->record_exists(self::JOBS, ['id' => $job->id]) ||
                    !$DB->record_exists('context', ['id' => $context->id])) {
                return false;
            }
            $transaction = $DB->start_delegated_transaction();
            $storage->delete_area_files($context->id, 'local_microlearning', self::AUDIO_AREA, (int)$job->id);
            $storage->create_file_from_pathname(
                self::file_record($context->id, (int)$job->userid, self::AUDIO_AREA, (int)$job->id, self::AUDIO_FILENAME),
                $wav
            );
            if ($timings || $segpaths) {
                slide_deck::save_job_segment_audios($context, (int)$job->userid, (int)$job->id, $timings, $segpaths);
            }
            self::set_status((int)$job->id, 'done');
            $transaction->allow_commit();
            return true;
        } catch (\Exception $error) {
            if (isset($transaction)) {
                $transaction->rollback($error);
            }
            throw $error;
        } finally {
            $workspace->release();
        }
    }

    /** @return ?array{done: int, total: int} */
    public static function get_job_progress(int $id): ?array {
        $raw = get_config('local_microlearning', self::ENGINE_PROGRESS_PREFIX . $id);
        if (!is_string($raw) || !preg_match('/\A(\d+)\/(\d+)\z/', trim($raw), $m)) {
            return null;
        }
        return ['done' => (int)$m[1], 'total' => (int)$m[2]];
    }

    private static function set_job_progress(int $id, ?array $progress): void {
        $key = self::ENGINE_PROGRESS_PREFIX . $id;
        if ($progress === null || empty($progress['total'])) {
            unset_config($key, 'local_microlearning');
        } else {
            set_config($key, ((int)$progress['done']) . '/' . ((int)$progress['total']), 'local_microlearning');
        }
    }

    private static function maybe_auto_publish(\context_course $context, \stdClass $job): void {
        $sectionnum = course_publisher::get_auto_publish_section((int)$job->id);
        if ($sectionnum === null || course_publisher::get_published_cmid((int)$job->id) > 0) {
            return;
        }
        try {
            course_publisher::publish_narration($context, $job, $sectionnum);
        } catch (\Throwable $error) {
            debugging('Microlearning auto-publish failed for job ' . $job->id . ': ' . $error->getMessage(), DEBUG_DEVELOPER);
        }
    }

    private static function get_remote_job_id(int $id): string {
        $value = get_config('local_microlearning', self::ENGINE_JOB_PREFIX . $id);
        return is_string($value) ? trim($value) : '';
    }

    private static function set_remote_job_id(int $id, ?string $remoteid): void {
        $key = self::ENGINE_JOB_PREFIX . $id;
        if ($remoteid === null || $remoteid === '') {
            unset_config($key, 'local_microlearning');
        } else {
            set_config($key, $remoteid, 'local_microlearning');
        }
    }

    private static function job_lock(int $id, int $wait = 0): \core\lock\lock {
        return self::lock('narration-job-' . $id, $wait);
    }

    private static function try_job_lock(int $id, int $wait = 0): ?\core\lock\lock {
        $lock = \core\lock\lock_config::get_lock_factory('local_microlearning')->get_lock('narration-job-' . $id, $wait);
        return $lock ?: null;
    }

    private static function workspace_lock(int $courseid, int $userid): \core\lock\lock {
        return self::lock("narration-workspace-$courseid-$userid", 5);
    }

    private static function lock(string $key, int $wait): \core\lock\lock {
        $lock = \core\lock\lock_config::get_lock_factory('local_microlearning')->get_lock($key, $wait);
        if (!$lock) {
            throw new \moodle_exception('speechbusy', 'local_microlearning');
        }
        return $lock;
    }

    private static function owned(string $table, int $courseid, int $userid, int $id, bool $required = true): ?\stdClass {
        global $DB;
        $result = $DB->get_record($table, ['id' => $id, 'courseid' => $courseid, 'userid' => $userid]);
        if (!$result && $required) {
            throw new \moodle_exception($table === self::VOICES ? 'voicenotfound' : 'narrationnotfound', 'local_microlearning');
        }
        return $result ?: null;
    }

    private static function queue_task(int $id): void {
        $task = new generate_narration();
        $task->set_custom_data(['id' => $id]);
        if (!\core\task\manager::queue_adhoc_task($task)) {
            throw new \moodle_exception('narrationqueuefailed', 'local_microlearning');
        }
    }

    private static function set_status(int $id, string $status, string $errorcode = ''): void {
        global $DB;
        $DB->update_record(self::JOBS, ['id' => $id, 'status' => $status, 'errorcode' => $errorcode, 'timemodified' => time()]);
    }

    private static function file_record(int $contextid, int $userid, string $area, int $id, string $filename): array {
        return [
            'contextid' => $contextid, 'component' => 'local_microlearning', 'filearea' => $area,
            'itemid' => $id, 'filepath' => '/', 'filename' => $filename, 'userid' => $userid,
            'mimetype' => 'audio/wav',
        ];
    }
}
