# Contribuyendo a ZuriApp

Seguimos un flujo de trabajo profesional para asegurar la calidad y estabilidad del código. Por favor sigue estas pautas al contribuir.

## Estrategia de Ramas y Despliegue

Usamos un flujo estructurado para mover el código desde desarrollo hasta producción.

### 1. Desarrollo (Local)

- Crea una nueva rama para tu funcionalidad: `git checkout -b feature/mi-funcionalidad`.
- Ejecuta la apicación localmente con Docker:
  ```bash
  docker-compose up
  ```
- Esto inicia el entorno completo con recarga en caliente (hot-reloading).

### 2. Staging (Pre-Producción)

- **Objetivo**: Verificar cambios en un entorno similar a producción.
- **Acción**: Crea un Pull Request (PR) desde tu rama feature hacia la rama **`stage`**.
- **Despliegue**: Al fusionar (merge) en `stage` se despliega automáticamente al entorno **ZuriApp-Staging** en Dokploy (VPS).
- **Verificación**: Prueba tus cambios en la URL de Staging.

### 3. Producción (En Vivo)

- **Objetivo**: Liberar cambios detallados y verificados a los usuarios.
- **Acción**: Crea un Pull Request desde `stage` hacia **`main`**.
- **Despliegue**: Al fusionar en `main` se despliega automáticamente al entorno **ZuriApp-Production** en Dokploy (VPS).

## Controles de Calidad (CI)

Nuestro pipeline de GitHub Actions se ejecuta automáticamente en cada Pull Request para asegurar:

- Que las dependencias se instalen correctamente.
- Que todas las pruebas automatizadas pasen.

Asegúrate de correr los checks y tests localmente antes de hacer push:

```bash
# Servidor
cd server
npm run type-check
npm run lint:check
npm run build
npm run test:run

# Cliente
cd client
npm run type-check
npm run lint:check
npm run build-only
npm run test:run
```

## Variables de Entorno

- `.env.example`: Plantilla versionada de variables de entorno requeridas y opcionales.
- `.env`: Configuración local de desarrollo (ignorado por git; no commitear).
- `server/config/env.config.ts`: Única fuente de lectura y validación de variables de entorno según `APP_ENV` (`local`, `staging`, `production`).
