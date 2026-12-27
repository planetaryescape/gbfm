Pod::Spec.new do |s|
  s.name = 'PrivatePreview'
  s.version = '1.0.0'
  s.summary = 'Private media preview'
  s.description = 'Ephemeral private media preview transport'
  s.license = { type: 'MIT' }
  s.author = 'GBFM'
  s.homepage = 'https://goosebumps.fm'
  s.platforms = { ios: '16.4' }
  s.swift_version = '5.9'
  s.source = { git: 'https://github.com/UsefulSoftwareCo/gbfm.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoAudio'
  s.source_files = '**/*.{h,m,swift}'
end
