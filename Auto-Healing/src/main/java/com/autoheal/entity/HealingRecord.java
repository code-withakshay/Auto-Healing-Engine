package com.autoheal.entity;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.persistence.*;
import lombok.Data;

@Entity
@Table(name = "healing_records")
@Data
public class HealingRecord {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false)
    @JsonProperty("user_id")
    private String userId;

    @Column(name = "company_code")
    @JsonProperty("company_code")
    private String companyCode;

    @Column(name = "broken_script", columnDefinition = "TEXT")
    @JsonProperty("broken_script")
    private String brokenScript;

    @Column(name = "healed_script", columnDefinition = "TEXT")
    private String healedScript;
}
