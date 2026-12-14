/**
 * Aethera Recap — Phase 3 Audiovisual Production Contracts
 *
 * Connects Story Engine outputs (RecapScript + ExtractedPanel[]) to the existing
 * @neuralbridge/cinema audiovisual infrastructure (Audio-First Timeline,
 * Smart Captions, Sound Engine loudness/ducking, and FFmpeg rendering).
 */

import type { AudioFirstDurationAudit } from '../../audio/audio-first-timeline.js';
import type { SmartCaptionArtifact, SmartCaptionStyle } from '../../captions/smart-captions.js';
import type { LoudnessPlatform, LoudnessTargetProfile } from '../../audio/sound-engine.js';
import type { Emotion, NarrativeIntent } from '../recap-types.js';

export type RecapMotionStyle =
	| 'ken_burns_in'
	| 'ken_burns_out'
	| 'pan_vertical'
	| 'pan_horizontal'
	| 'static_focus'
	| 'impact_push'
	| 'parallax';

export type RecapTransitionKind = 'cut' | 'crossfade' | 'flash_white' | 'dip_black';

export type RecapSfxKind =
	| 'whoosh'
	| 'impact_hit'
	| 'tension_riser'
	| 'page_turn'
	| 'emotional_swell';

export interface RecapMotionKeyframe {
	/** Normalized focal center X (0..1). */
	x: number;
	/** Normalized focal center Y (0..1). */
	y: number;
	/** Zoom factor (>= 1.0). */
	zoom: number;
}

export interface RecapPanelShot {
	shotId: string;
	sceneId: string;
	sceneIndex: number;
	panelId: string;
	pageNumber: number;
	imagePath: string;
	startMs: number;
	endMs: number;
	durationMs: number;
	motionStyle: RecapMotionStyle;
	focalStart: RecapMotionKeyframe;
	focalEnd: RecapMotionKeyframe;
	transitionIn: RecapTransitionKind;
	/** True when motion/VFX parameters are constrained to preserve speech balloon legibility. */
	balloonSafeZoneProtected: boolean;
	/** Optional narration/caption metadata carried into platform-specific variants. */
	narrationAudioPath?: string;
	captionText?: string;
	/** Framing crop audit (Phase 3.1): flags if zoom/aspect could clip characters, text, or key action. */
	framingCropRisk: { atRisk: boolean; reason?: string };
	emotion: Emotion;
	narrativeIntent: NarrativeIntent;
	/**
	 * Multi-panel layout: compact panels that would leave most of the frame empty share the
	 * screen. Each panel is revealed when the narration reaches it and stays until the shot ends.
	 * `panelId`/`imagePath` keep pointing at the first panel for backward compatibility.
	 */
	layout?: RecapShotLayout;
}

export interface RecapShotLayoutPanel {
	panelId: string;
	imagePath: string;
	/** Reveal time relative to the shot start (the first panel is 0). */
	revealAtMs: number;
}

export interface RecapShotLayout {
	/** `row`: side by side (landscape frames); `column`: stacked (portrait frames). */
	kind: 'row' | 'column';
	panels: RecapShotLayoutPanel[];
}

export interface RecapSfxCue {
	cueId: string;
	sceneId: string;
	timeMs: number;
	sfxKind: RecapSfxKind;
	gainDb: number;
	reason: string;
}

export interface RecapVfxSpec {
	sceneId: string;
	vignetteStrength: number;
	contrastBoost: number;
	shakeIntensity: number;
	balloonSafe: boolean;
}

export interface RecapAudioDuckingConfig {
	platform: LoudnessPlatform;
	loudnessProfile: LoudnessTargetProfile;
	voiceGainDb: number;
	musicBaseGainDb: number;
	musicDuckingDb: number;
	sidechainFilter: string;
	loudnormFilter: string;
}

export type RecapScriptApprovalStatus = 'approved_editorial' | 'technical_fixture_unapproved';

export interface RecapAudiovisualPlan {
	schemaVersion: 1;
	chapterId: string;
	scriptTitle: string;
	/** Explicitly marks synthetic/test fixtures so they are never mistaken for real Phase 2.2.4 E2E results. */
	isSyntheticFixture: boolean;
	approvalStatus: RecapScriptApprovalStatus;
	renderTarget: 'preview' | 'master';
	aspectRatio: '16:9' | '9:16';
	width: number;
	height: number;
	fps: number;
	totalDurationMs: number;
	shots: RecapPanelShot[];
	sfxCues: RecapSfxCue[];
	vfxSpecs: RecapVfxSpec[];
	ducking: RecapAudioDuckingConfig;
	captions: SmartCaptionArtifact;
	durationAudit: AudioFirstDurationAudit;
	/** Optional semantic event-level alignments synced to real WAV speech boundaries (Phases 2–3). */
	beatAlignments?: Array<{
		beatIndex: number;
		sceneId: string;
		clauseText: string;
		panelId: string;
		semanticScore: number;
		matchedTerms: string[];
		speechStartMs: number;
		speechEndMs: number;
		displayStartMs: number;
		displayEndMs: number;
		alignmentMethod: 'whisper_word_aligned' | 'wav_pause_aligned' | 'speech_envelope_aligned';
	}>;
	createdAtIso: string;
}

export interface SynthesizedSceneAudio {
	sceneId: string;
	audioPath: string;
	speechDurationMs: number;
	pauseAfterMs: number;
	provider: string;
	voiceId?: string;
	modelId?: string;
	speed?: number;
	language?: string;
	sessionMode?: 'single_session' | 'chunked';
	isFallback: boolean;
}

/**
 * Pluggable TTS port for Phase 3. Production hosts can inject ElevenLabs,
 * VoiceStudio, or Windows SAPI; deterministic fallback generates timed WAVs
 * for offline technical verification without depending on external LLM CLIs.
 */
export interface RecapTtsSynthesisPort {
	readonly name: string;
	synthesizeScene(input: {
		sceneId: string;
		text: string;
		emotion: Emotion;
		estimatedDurationSec: number;
		outputPath: string;
	}): Promise<SynthesizedSceneAudio>;
	/** Optional continuous single-session synthesis for consistent voice identity across the full video. */
	synthesizeContinuous?(input: {
		chapterId: string;
		fullText: string;
		estimatedDurationSec: number;
		outputPath: string;
	}): Promise<SynthesizedSceneAudio>;
}

export type RecapPhase3Stage =
	| 'audio_sync'
	| 'visual_plan'
	| 'captions'
	| 'preview_render'
	| 'gate_h'
	| 'gate_i'
	| 'gate_j'
	| 'master_render';

export interface RecapPhase3Checkpoint {
	schemaVersion: 1;
	chapterId: string;
	renderTarget: 'preview' | 'master';
	completedStages: RecapPhase3Stage[];
	lastUpdatedAtIso: string;
	synthesizedSegments?: SynthesizedSceneAudio[];
	planPath?: string;
	captionsPath?: string;
	previewMp4Path?: string;
	masterMp4Path?: string;
	gateHVerdict?: GateHVerdict;
	gateIVerdict?: 'pass' | 'needs_review' | 'fail';
	gateJVerdict?: 'pass' | 'needs_review' | 'fail';
	/** Content/provider identity that makes synthesized audio reusable. */
	audioCheckpointKey?: string;
	warnings: string[];
}

export type GateHVerdict = 'pass' | 'needs_review' | 'fail';

export type GateHIssueCode =
	| 'audio_clipped'
	| 'duplicate_consecutive_panel'
	| 'visual_coverage_gap'
	| 'scene_order_violation'
	| 'balloon_readability_risk'
	| 'missing_panel_file'
	| 'synthetic_fixture_unapproved'
	| 'mp4_probe_mismatch'
	| 'framing_crop_risk'
	| 'audio_truncated'
	| 'unexpected_audio_silence'
	| 'scene_visual_coverage_gap'
	| 'mp4_decode_error'
	| 'last_frame_missing';

export interface GateHFinding {
	code: GateHIssueCode;
	severity: 'critical' | 'warning';
	sceneId?: string;
	shotId?: string;
	detail: string;
}

export interface GateHReport {
	gate: 'H_audiovisual_quality';
	verdict: GateHVerdict;
	checkedAtIso: string;
	reasons: string[];
	metrics: Record<string, number | string | boolean>;
	findings: GateHFinding[];
}

export interface RecapVisualPlannerOptions {
	/** Let compact consecutive panels share the screen, revealed with the narration (default true). */
	multiPanelLayout?: boolean;
	renderTarget?: 'preview' | 'master';
	aspectRatio?: '16:9' | '9:16';
	width?: number;
	height?: number;
	fps?: number;
	platform?: LoudnessPlatform;
	captionStyle?: SmartCaptionStyle;
	isSyntheticFixture?: boolean;
	approvalStatus?: RecapScriptApprovalStatus;
}
