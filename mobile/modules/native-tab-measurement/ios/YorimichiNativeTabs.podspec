Pod::Spec.new do |spec|
  spec.name = 'YorimichiNativeTabs'
  spec.version = '1.0.0'
  spec.summary = 'Measures native tab items for the interface guide.'
  spec.homepage = 'https://github.com/indian-to-the-right/asari194617-poc'
  spec.license = 'UNLICENSED'
  spec.author = 'Yorimichi Ride'
  spec.platform = :ios, '16.4'
  spec.source = { :git => spec.homepage + '.git', :tag => spec.version.to_s }
  spec.source_files = '*.swift'
  spec.static_framework = true
  spec.dependency 'ExpoModulesCore'
end
