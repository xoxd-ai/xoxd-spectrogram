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
# --check regenerates in memory and exits 1 when the committed WAV differs, when a
# number or other fixture field differs, or when source_code_sha256 differs: a
# SHA-256 of each signal source's Ripper token stream with comments, =begin
# blocks, blank lines and trailing whitespace removed (magic comments and
# __END__ data kept). source_sha256 (raw bytes) stays recorded for provenance
# but is informational: a comment-only edit to a signal source does not stale
# the fixtures, any code edit does.
require "digest"
require "json"
require "ripper"

module SpectrogramFixtures
  PACKAGE = File.expand_path("..", __dir__)
  DECK = File.expand_path(ENV.fetch("XORUBY_ROOT", File.join(PACKAGE, "../..")))
  SCHEMA = "xoxd-spectrogram-ruby-fixture-v1"
  GENERATOR = "packages/xoxd_spectrogram/scripts/ruby-fixtures.rb"
  CODE_DIGEST = "sha256 of Ripper tokens without comments, blank lines or trailing spaces (ripper-code-v1)"
  OUT = File.join(PACKAGE, "test/fixtures/ruby")
  SOURCES = %w[app/services/live_lab/signal.rb app/services/live_lab/signal/pcen.rb
    app/services/live_lab/signal/mixup.rb app/services/live_lab/signal/recipe.rb].freeze
  INFORMATIONAL = %w[source_sha256].freeze
  MAGIC = /\A#.*\b(?:frozen[_-]string[_-]literal|encoding|coding|warn[_-]indent|shareable[_-]constant[_-]value)\s*:/i
  LINE_END = %i[on_nl on_ignored_nl].freeze
  DROPPED = %i[on_embdoc_beg on_embdoc on_embdoc_end].freeze

  def self.load_signal!(deck = DECK)
    %w[signal signal/pcen signal/mixup signal/recipe].each do |name|
      require File.join(deck, "app/services/live_lab/#{name}")
    end
    {Signal: LiveLab::Signal, Pcen: LiveLab::Signal::Pcen, Mixup: LiveLab::Signal::Mixup}.each do |name, value|
      const_set(name, value) unless const_defined?(name, false)
    end
  end

  # Code identity of one Ruby source. Every newline, blank line and comment line
  # collapses to one :nl; whitespace before a line end is dropped; everything
  # else (identifiers, literals, operators, inner spacing, indentation) is kept.
  def self.code_tokens(source)
    tokens = []
    Ripper.lex(source).each do |_, type, text, _|
      next if DROPPED.include?(type)
      if type == :on_comment
        tokens << [:magic, text.strip] if text.match?(MAGIC)
        type = :on_nl if text.end_with?("\n")
        next unless type == :on_nl
      end
      if LINE_END.include?(type)
        tokens.pop while tokens.last&.first == :on_sp
        tokens << [:nl] unless tokens.empty? || tokens.last == [:nl]
      else
        tokens << [type, text]
      end
    end
    tokens.pop while tokens.last == [:nl] || tokens.last&.first == :on_sp
    data = source.split(/^__END__\r?\n/, 2)[1] if source.match?(/^__END__$/)
    data ? tokens + [[:__END__, data]] : tokens
  end

  def self.code_sha256(source)
    Digest::SHA256.hexdigest(JSON.generate(code_tokens(source)))
  end

  def self.provenance(deck = DECK)
    texts = SOURCES.to_h { |path| [path, File.binread(File.join(deck, path))] }
    {generator: GENERATOR,
     source_sha256: texts.transform_values { |bytes| Digest::SHA256.hexdigest(bytes) },
     source_code_digest: CODE_DIGEST,
     source_code_sha256: texts.transform_values { |bytes| code_sha256(bytes.dup.force_encoding(Encoding::UTF_8)) }}
  end

  # nil when a committed fixture still matches the generated document; otherwise
  # the reason. Informational fields must be present with the same keys, but their
  # values may differ (a comment-only edit changes them and nothing else).
  def self.drift(committed_text, document)
    committed = JSON.parse(committed_text)
    generated = JSON.parse(JSON.generate(document))
    INFORMATIONAL.each do |key|
      return "#{key} paths differ" unless committed[key].is_a?(Hash) && committed[key].keys == generated[key].keys
    end
    strip = ->(doc) { doc.except(*INFORMATIONAL) }
    return nil if strip.call(committed) == strip.call(generated)
    keys = (committed.keys | generated.keys) - INFORMATIONAL
    "differs in #{keys.reject { |key| committed[key] == generated[key] }.join(", ")}"
  rescue JSON::ParserError => error
    "unparseable: #{error.message.lines.first&.strip}"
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
    load_signal!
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
        reason = File.exist?(path) ? drift(File.read(path), document) : "missing"
        stale << "#{path} (#{reason})" if reason
      else
        File.write(path, text)
      end
    end
    abort("stale Ruby fixtures (run without --check):\n  #{stale.join("\n  ")}") unless stale.empty?
  end
end

SpectrogramFixtures.run(check: ARGV.include?("--check")) if $PROGRAM_NAME == __FILE__
