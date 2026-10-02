# frozen_string_literal: true

# Full-precision reference numbers for the xoxd_spectrogram DSP core, computed
# with the deck's own LiveLab::Signal (app/services/live_lab/signal.rb and
# signal/{pcen,mixup,recipe}.rb) and written as committed JSON under
# test/fixtures/ruby/, beside a byte copy of the input (test/fixtures/reference-16000.wav). Ruby is the measured reference; the TypeScript core is a
# second implementation that vitest holds to these files. Nothing is rounded.
#
#   ruby packages/xoxd_spectrogram/scripts/ruby-fixtures.rb [--check]
#   XORUBY_ROOT=/path/to/xoruby-2026 ruby scripts/ruby-fixtures.rb   # from the module's own repo
#
# --check regenerates in memory and exits 1 when a committed file differs.
require "digest"
require "json"

PACKAGE = File.expand_path("..", __dir__)
DECK = File.expand_path(ENV.fetch("XORUBY_ROOT", File.join(PACKAGE, "../..")))
%w[signal signal/pcen signal/mixup signal/recipe].each do |name|
  require File.join(DECK, "app/services/live_lab/#{name}")
end

module SpectrogramFixtures
  Signal = LiveLab::Signal
  Pcen = LiveLab::Signal::Pcen
  Mixup = LiveLab::Signal::Mixup
  SCHEMA = "xoxd-spectrogram-ruby-fixture-v1"
  GENERATOR = "packages/xoxd_spectrogram/scripts/ruby-fixtures.rb"
  OUT = File.join(PACKAGE, "test/fixtures/ruby")
  SOURCES = %w[app/services/live_lab/signal.rb app/services/live_lab/signal/pcen.rb
    app/services/live_lab/signal/mixup.rb app/services/live_lab/signal/recipe.rb].freeze

  def self.provenance
    {generator: GENERATOR,
     source_sha256: SOURCES.to_h { |path| [path, Digest::SHA256.hexdigest(File.binread(File.join(DECK, path)))] }}
  end

  def self.reference
    manifest = JSON.parse(File.binread(File.join(DECK, "public/signal/manifest.json")))
    row = manifest.fetch("files").find { |item| item["sample_rate_hz"] == 16_000 }
    bytes = File.binread(File.join(DECK, "public", row.fetch("file")))
    sha = Digest::SHA256.hexdigest(bytes)
    raise "#{row["file"]} does not match public/signal/manifest.json" unless sha == row["sha256"]
    samples = Signal.pcm16_wav(bytes, sample_rate: 16_000) or raise "not mono PCM16 at 16 kHz"
    [samples, {file: row["file"], sha256: sha, sample_rate_hz: 16_000, samples: samples.length}]
  end

  def self.filters_doc(config)
    {parameters: config.to_h_public, bins: config.bins, edges_hz: Signal.mel_edges(config),
     filters: Signal.mel_filters(config).map { |first, weights| {first: first, weights: weights} }}
  end

  def self.build
    samples, input = reference
    config = Signal::DEFAULT
    power = Signal.power_frames(samples, config)
    mel_power = Signal.apply_mel(power, config)
    alt_a = Pcen::Params.new(time_constant: 0.06, gain: 0.8, bias: 10.0, power: 0.25)
    alt_b = Pcen::Params.new(time_constant: 1.5, gain: 0.5, bias: 0.5, power: 0.9, eps: 1e-4, input_scale: 1.0)
    params_h = ->(p) { p.to_h.merge(smoothing: p.smoothing(config)) }

    record = {start_sample: 4000, end_sample: 12_000}
    crop = samples[record[:start_sample]...record[:end_sample]]
    a = mel_power.first(4)
    b = mel_power.last(4)
    mix_stream = Mixup.stream(20_261_011, "mixup")
    back_stream = Mixup.stream(20_261_011, "background")
    labels_a = [1.0, 0.0, 1.0, 0.0]
    labels_b = [0.0, 0.0, 1.0, 1.0]
    raw = Mixup::Stream.new(42)

    {
      "window-400" => {window: Signal.window(400), sum: Signal.window(400).sum},
      "mel-filters-default" => filters_doc(config),
      "mel-filters-recipe2021" => filters_doc(Signal::Recipe::CONFIG),
      "power-frames-reference16k" => {
        input: input, parameters: config.to_h_public, frame_count: power.length,
        offsets: Signal.frame_offsets(samples.length, config),
        frames: [0, 21, 97].to_h { |index| [index.to_s, power[index]] }
      },
      "logmel-reference16k" => {input: input, spectrogram: Signal.spectrogram(samples, config: config, scale: :mel, compression: :db)},
      "pcen-reference16k" => {
        input: input, parameters: config.to_h_public, layout: "frame-major",
        sets: [["default", Pcen::DEFAULT], ["fast", alt_a], ["slow", alt_b]].map do |name, params|
          {name: name, params: params_h.call(params), pcen: Pcen.apply(mel_power, config, params)}
        end
      },
      "mixup" => {
        layout: "frame-major mel power; a = reference frames 0-3, b = frames 94-97",
        a: a, b: b,
        blends: [0.25, 0.6337504017721418].map { |w| {weight: w, mixed: Mixup.blend(a, b, w)} },
        labels_a: labels_a, labels_b: labels_b,
        union_labels: Mixup.union_labels(labels_a, labels_b),
        background_labels: Mixup.background_mix(a, b, 0.8, labels_a).last,
        stream_seed: 42,
        stream_u64: Array.new(16) { raw.next_u64.to_s },
        stream_uniform: Array.new(16) { raw.uniform },
        purpose_seed: 20_261_011,
        purpose_state: {"mixup" => Mixup.stream(20_261_011, "mixup").state.to_s, "background" => Mixup.stream(20_261_011, "background").state.to_s},
        mixup_weights: Array.new(8) { Mixup.mixup_weight(mix_stream, 2) },
        background_weights: Array.new(8) { Mixup.background_weight(back_stream, 0.4) },
        permutation_seed: 7,
        permutation_10: Mixup::Stream.new(7).permutation(10)
      },
      "record-crop" => {
        input: input, note: "the 2026 record's sample span on the reference audio, not the record's own clip",
        record: record, cropped_samples: crop.length,
        shape: [1, config.n_mels, Signal.frame_offsets(crop.length, config).length],
        log_mel: Signal.log_mel(crop, config), layout: "frame-major"
      }
    }.to_h do |name, body|
      [name, {schema: SCHEMA, fixture: name}.merge(body).merge(provenance)]
    end
  end

  WAV = File.join(PACKAGE, "test/fixtures/reference-16000.wav")

  def self.run(check:)
    stale = []
    wav = File.binread(File.join(DECK, "public/signal/reference-16000.wav"))
    if check
      stale << WAV unless File.exist?(WAV) && File.binread(WAV) == wav
    else
      File.binwrite(WAV, wav)
    end
    build.each do |name, document|
      path = File.join(OUT, "#{name}.json")
      text = "#{JSON.generate(document)}\n"
      if check
        stale << path unless File.exist?(path) && File.read(path) == text
      else
        File.write(path, text)
      end
    end
    abort("stale Ruby fixtures (run without --check):\n  #{stale.join("\n  ")}") unless stale.empty?
  end
end

SpectrogramFixtures.run(check: ARGV.include?("--check")) if $PROGRAM_NAME == __FILE__
