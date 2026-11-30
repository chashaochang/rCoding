class BoardWeatherPreferenceModel {
  const BoardWeatherPreferenceModel({
    required this.configured,
    required this.city,
    required this.displayName,
    required this.timezone,
    this.latitude,
    this.longitude,
    this.updatedAt,
  });

  final bool configured;
  final String city;
  final String displayName;
  final String timezone;
  final double? latitude;
  final double? longitude;
  final String? updatedAt;

  factory BoardWeatherPreferenceModel.fromJson(Map<String, dynamic> json) {
    return BoardWeatherPreferenceModel(
      configured: json['configured'] == true,
      city: json['city']?.toString() ?? '',
      displayName: json['displayName']?.toString() ?? '',
      timezone: json['timezone']?.toString() ?? '',
      latitude: _readDouble(json['latitude']),
      longitude: _readDouble(json['longitude']),
      updatedAt: json['updatedAt']?.toString(),
    );
  }
}

class BoardPreferencesModel {
  const BoardPreferencesModel({required this.weather});

  final BoardWeatherPreferenceModel weather;

  factory BoardPreferencesModel.fromJson(Map<String, dynamic> json) {
    final weatherJson =
        (json['weather'] as Map?)?.cast<String, dynamic>() ??
        const <String, dynamic>{};
    return BoardPreferencesModel(
      weather: BoardWeatherPreferenceModel.fromJson(weatherJson),
    );
  }
}

double? _readDouble(Object? value) {
  if (value is num) {
    return value.toDouble();
  }
  return double.tryParse(value?.toString() ?? '');
}
