FROM maven:3.9.11-eclipse-temurin-21 AS build
WORKDIR /build
COPY pom.xml .
COPY src ./src
RUN mvn --batch-mode clean verify

FROM eclipse-temurin:21-jre
RUN groupadd --gid 10001 kroad && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin kroad && install -d -o kroad -g kroad /data
WORKDIR /app
COPY --from=build /build/target/kroad-spring-1.0.0.jar app.jar
USER 10001:10001
ENV SERVER_ADDRESS=0.0.0.0 SERVER_PORT=8080 SPRING_DATASOURCE_URL=jdbc:h2:file:/data/kroad
EXPOSE 8080
ENTRYPOINT ["java","-jar","/app/app.jar"]
