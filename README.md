# EtxeBabes · prototipoa / prototipo

**Beroaren eta hotzaren arriskua, etxez etxe · El riesgo de calor y frío, casa por casa**

Prototipo de la idea EtxeBabes, presentada al concurso Open Data Euskadi 2026 (modalidad Ideas, categoría Sanitaria y Social). Enseña el núcleo de la idea con datos abiertos reales: se busca un portal de Euskadi y, para cada vivienda con certificado energético, calcula una vulnerabilidad de 0 a 100 y la cruza con la previsión de Euskalmet de los próximos tres días.

No es un servicio oficial y el índice no está validado.

## Datos

| Qué | De dónde | Cómo |
|---|---|---|
| Certificados de cada portal (consumo, año, texto de la planta, demanda) | [API de certificados de eficiencia energética](https://opendata.euskadi.eus/api-energy-efficiency/) | En directo desde el navegador |
| Temperatura mínima y máxima de las tres capitales, tres días | [Predicción meteorológica actual](https://opendata.euskadi.eus/catalogo/-/prediccion-meteorologica-actual/) (Euskalmet, fichero XML público sin clave) | En directo desde el navegador |
| Población de 65 años o más, mujeres de 75 años o más y antigüedad media de las viviendas | [API de Udalmap](https://opendata.euskadi.eus/api-udalmap/), indicadores 43, 176 y 175 | En directo desde el navegador |
| Coordenadas del portal | [API de NORA](https://opendata.euskadi.eus/api-nora/) | En directo desde el navegador |
| Centros sanitarios con coordenadas | [API del Directorio](https://opendata.euskadi.eus/api-directory/) | Descargados con `python scripts/datos.py` (`data/centros.json`) |
| Distribución por letra y por década | [Registro de certificados de eficiencia energética](https://opendata.euskadi.eus/catalogo/-/registro-de-certificados-de-eficiencia-energetica-de-euskadi/) | Agregado el 16-12-2026 (`data/euskadi.json`, `data/municipios.json`) |

Datos de Open Data Euskadi, con licencia CC BY 4.0.

## Índice (provisional)

1. Vulnerabilidad de la vivienda (0-100) = 60 % consumo de energía primaria no renovable por m² (0 puntos con 50 kWh/m² o menos, 100 con 300 o más) + 40 % año de construcción (antes de 1980, 100; 1980-2006, 60; 2007-2013, 30; desde 2014, 10).
2. Factor del día (0-1): frío = (15 − mínima) / 15; calor = (máxima − 27) / 10.
3. Riesgo del día = vulnerabilidad × factor: alto desde 50, medio desde 25.

## Límites

- La API de Euskalmet exige una clave (JWT). El prototipo usa el fichero público sin clave: solo tres días y la capital de cada territorio, sin avisos oficiales.
- La planta es un texto libre y el registro no dice cuántas plantas tiene el edificio: no entra en el índice.
- El Directorio no dice si un centro está climatizado: la distancia se enseña, pero no entra en el índice.
- Solo aparecen las viviendas con certificado.

## Técnica

HTML, CSS y JavaScript sin dependencias ni compilación, en euskera y castellano. Sitio estático con cabeceras de seguridad (`vercel.json`). Sin cookies ni analítica.

- En local: `python -m http.server` y abrir `http://localhost:8000`.
- Pruebas: `npm test` (Node 22 o posterior).

## Licencia

Código: MIT. Autor: Antonio González Fernández.
